package expo.modules.workspacerunner;

import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.AtomicFile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;

/** Only the signed engine sees these handles. No path from the guest crosses this boundary. */
public final class WorkspaceFiles implements AutoCloseable {
  private final File root;
  private final File bundled;
  private final JSONArray hosts;
  private final Map<String, RandomAccessFile> files = new HashMap<>();
  private final SecureRandom entropy = new SecureRandom();
  private RandomAccessFile journal;
  private File scratch;
  private long cursor;

  public WorkspaceFiles(File root, File bundled, JSONArray hosts) {
    this.bundled = bundled;
    this.root = root;
    this.hosts = hosts;
  }

  private static void require(boolean ok) throws IOException {
    if (!ok || Thread.currentThread().isInterrupted()) throw new IOException("Invalid workspace operation");
  }

  private static String digest(String text) throws IOException {
    require(text.matches("[a-f0-9]{64}"));
    return text;
  }

  private static void checkPath(File path) throws IOException {
    require(path.getCanonicalFile().equals(path.getAbsoluteFile()));
  }

  private RandomAccessFile open(String name, File path, boolean writable) throws Exception {
    checkPath(path);
    require(!java.nio.file.Files.isSymbolicLink(path.toPath()));
    RandomAccessFile handle = new RandomAccessFile(path, writable ? "rw" : "r");
    try {
      StructStat stat = Os.fstat(handle.getFD());
      require(OsConstants.S_ISREG(stat.st_mode) && stat.st_nlink == 1 && !files.containsKey(name));
      files.put(name, handle);
      return handle;
    } catch (Exception error) {
      handle.close();
      throw error;
    }
  }

  private RandomAccessFile verify(File directory, JSONObject asset, String name) throws Exception {
    String hash = digest(asset.getString("sha256"));
    RandomAccessFile handle = open(name == null ? hash : name, new File(directory, hash), false);
    require(handle.length() == asset.getLong("bytes") && handle.length() > 0);
    MessageDigest sha = MessageDigest.getInstance("SHA-256");
    byte[] buffer = new byte[512 * 1024];
    for (int n; (n = handle.read(buffer)) != -1;) {
      require(!Thread.currentThread().isInterrupted());
      sha.update(buffer, 0, n);
    }
    StringBuilder actual = new StringBuilder();
    for (byte b : sha.digest()) actual.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
    require(hash.contentEquals(actual));
    handle.seek(0);
    return handle;
  }

  public byte[] read(String name, double offset, int length) throws Exception {
    long position = (long) offset;
    require(offset == position && position >= 0 && length >= 0);
    if ("entropy".equals(name)) {
      require(length <= 65536);
      byte[] bytes = new byte[length];
      entropy.nextBytes(bytes);
      return bytes;
    }
    RandomAccessFile handle = files.get(name);
    require(handle != null);
    if (length == 0 && "kernel".equals(name)) length = Math.toIntExact(handle.length());
    require(length > 0 && length <= 32 * 1024 * 1024);
    byte[] bytes = new byte[length];
    handle.seek(position);
    handle.readFully(bytes);
    return bytes;
  }

  public boolean write(double offset, ByteBuffer bytes) throws IOException {
    require(offset == cursor && bytes.hasRemaining());
    FileChannel channel = journal.getChannel();
    while (bytes.hasRemaining()) {
      int written = channel.write(bytes, cursor);
      require(written > 0);
      cursor += written;
    }
    return true;
  }

  public Object run(WorkspaceV8 engine, String mode, JSONObject installation, JSONObject operation) throws Exception {
    String key = digest(installation.getString("key"));
    File directory = new File(root, digest(installation.getString("scope")));
    File objects = new File(directory, "objects");
    JSONObject host = installation.getJSONObject("host");
    boolean trusted = false;
    for (int i = 0; i < hosts.length(); i++) {
      if (hosts.getString(i).equals(host.getString("sha256"))) trusted = true;
    }
    require(trusted);
    RandomAccessFile source = verify(bundled, host, "host");
    verify(bundled, installation.getJSONObject("kernel"), "kernel");
    verify(bundled, installation.getJSONObject("rootfs"), "root");
    if ("prepare".equals(mode)) {
      JSONArray packages = installation.getJSONArray("packages");
      for (int i = 0; i < packages.length(); i++) verify(objects, packages.getJSONObject(i), null);
    }
    boolean executing = "execute".equals(mode);
    boolean published = executing || ("probe".equals(mode) && installation.has("systemDigest"));
    File folder = new File(directory, "installations/" + key + (published ? "" : ".part"));
    File image = new File(folder, "system.img");
    long systemLength = "prepare".equals(mode) ? 0 : open("system", image, false).length();
    AtomicFile committed = null;
    if (executing) {
      File project = new File(directory, "projects/" + digest(operation.getString("project")));
      image = new File(project, "project.img");
      File marker = new File(project, "committed");
      checkPath(marker);
      committed = new AtomicFile(marker);
      if (marker.exists()) {
        require(marker.length() > 0 && marker.length() < 32);
        cursor = Long.parseLong(new String(committed.readFully(), StandardCharsets.UTF_8));
        require(cursor > 0);
      }
    } else if ("probe".equals(mode)) {
      scratch = image = new File(folder, "probe.img");
    }
    journal = open("project", image, true);
    require(journal.length() >= cursor);
    journal.setLength(cursor);
    JSONObject request = new JSONObject().put("mode", mode).put("installation", installation)
        .put("operation", operation).put("systemLength", systemLength).put("projectLength", cursor);
    byte[] code = new byte[Math.toIntExact(source.length())];
    source.readFully(code);
    JSONObject response = new JSONObject(engine.run(new String(code, StandardCharsets.UTF_8),
        request.toString(), this, executing && "install".equals(operation.getString("kind"))));
    require(response.getLong("length") == cursor);
    Object value = response.get("result");
    journal.getFD().sync();
    if (committed != null && ((JSONObject) value).optInt("exitCode", -1) == 0) {
      FileOutputStream stream = committed.startWrite();
      try {
        stream.write(Long.toString(cursor).getBytes(StandardCharsets.UTF_8));
        require(!Thread.currentThread().isInterrupted());
        committed.finishWrite(stream);
      } catch (Exception error) {
        committed.failWrite(stream);
        throw error;
      }
    }
    return value;
  }

  @Override public void close() {
    for (RandomAccessFile file : files.values()) {
      try { file.close(); } catch (IOException ignored) {}
    }
    if (scratch != null) scratch.delete();
  }
}
