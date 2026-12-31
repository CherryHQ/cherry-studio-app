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
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;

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
  WorkspaceSnapshot snapshot;
  private boolean reusable;

  private final Consumer<String> restoreBundled;
  private Map<String, ImageStamp> verified;
  private String owner;
  private final File documents;
  private JSONArray sources;
  private File exchange;
  private File compactImage;
  private String currentFile;

  public WorkspaceFiles(File root, File bundled, JSONArray hosts, File documents,
                        Consumer<String> restoreBundled) {
    this.restoreBundled = restoreBundled;
    this.documents = documents;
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

  // Only the four immutable images get stamps, scoped to this worker's live engine.
  // File paths and descriptor numbers can be reused after an atomic replacement.
  static final class ImageStamp {
    private final String identity;
    private final StructStat stat;

    ImageStamp(String identity, RandomAccessFile file) throws Exception {
      this.identity = identity;
      stat = Os.fstat(file.getFD());
    }

    boolean matches(ImageStamp other) {
      return other != null && identity.equals(other.identity)
          && stat.st_dev == other.stat.st_dev && stat.st_ino == other.stat.st_ino
          && stat.st_size == other.stat.st_size && stat.st_mtim.equals(other.stat.st_mtim)
          && stat.st_ctim.equals(other.stat.st_ctim);
    }
  }

  private void verify(File directory, JSONObject asset, String name) throws Exception {
    String hash = digest(asset.getString("sha256"));
    File path = new File(directory, hash);
    RandomAccessFile handle = open(name == null ? hash : name, path, false);
    long bytes = asset.getLong("bytes");
    require(bytes > 0);
    if (handle.length() == bytes && matches(handle, hash, name)) return;

    // Only the packaged base has an authoritative offline replacement. No guest
    // command has started. Never replace a published system or a tool archive.
    require(name != null && directory.equals(bundled));
    files.remove(name).close();
    restoreBundled.accept(hash);
    handle = open(name, path, false);
    require(handle.length() == bytes && matches(handle, hash, name));
  }

  private boolean matches(RandomAccessFile handle, String hash, String name) throws Exception {
    ImageStamp before = name == null ? null : new ImageStamp(owner + hash, handle);
    if (before != null && before.matches(verified.get(name))) return true;
    MessageDigest sha = MessageDigest.getInstance("SHA-256");
    byte[] buffer = new byte[512 * 1024];
    for (int n; (n = handle.read(buffer)) != -1;) {
      require(!Thread.currentThread().isInterrupted());
      sha.update(buffer, 0, n);
    }
    StringBuilder actual = new StringBuilder();
    for (byte b : sha.digest()) actual.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
    if (!hash.contentEquals(actual)) return false;
    if (before != null) {
      require(before.matches(new ImageStamp(owner + hash, handle)));
      verified.put(name, before);
    }
    handle.seek(0);
    return true;
  }

  public String hostSource() throws IOException {
    RandomAccessFile source = files.get("host");
    byte[] code = new byte[Math.toIntExact(source.length())];
    source.readFully(code);
    return new String(code, StandardCharsets.UTF_8);
  }

  public boolean canResume() {
    return reusable;
  }

  // Keep one project handle open. The entire folder can contain more files than the FD limit.
  private RandomAccessFile projectFile(String name) throws Exception {
    if (name.equals(currentFile)) return files.get(name);
    if (currentFile != null) files.remove(currentFile).close();
    currentFile = null;
    boolean source = name.startsWith("source:");
    require(source || name.startsWith("staged:"));
    int slot = Integer.parseInt(name.substring(7));
    require(slot >= 0);
    File target;
    if (source) {
      require(sources != null);
      String key = sources.getString(slot);
      require(!key.startsWith("/") && key.indexOf('\0') < 0);
      target = new File(documents, key);
      require(target.getPath().startsWith(documents.getPath() + "/") &&
          target.getParent().endsWith("/Data/Files") &&
          target.getName().matches("[a-fA-F0-9-]{36}(\\.[^/]+)?"));
    } else if (compactImage != null) {
      require(slot == 0);
      target = scratch = compactImage;
    } else {
      require(exchange != null);
      target = new File(exchange, Integer.toString(slot));
    }
    RandomAccessFile handle = open(name, target, !source);
    currentFile = name;
    return handle;
  }

  public long sourceSize(int slot) {
    try {
      return projectFile("source:" + slot).length();
    } catch (java.io.FileNotFoundException missing) {
      return -2;
    } catch (Exception invalid) {
      return -1;
    }
  }

  public boolean resize(int slot, double size) throws Exception {
    require(size >= 0 && size == (long) size);
    projectFile("staged:" + slot).setLength((long) size);
    return true;
  }

  public boolean stage(int slot, double offset, ByteBuffer data) throws Exception {
    require(data.hasRemaining() && offset >= 0 && offset == (long) offset);
    FileChannel channel = projectFile("staged:" + slot).getChannel();
    long position = (long) offset;
    while (data.hasRemaining()) {
      int n = channel.write(data, position);
      require(n > 0);
      position += n;
    }
    return true;
  }

  public int kernelLength() throws IOException {
    return Math.toIntExact(files.get("kernel").length());
  }

  public void read(String name, double offset, ByteBuffer target) throws Exception {
    long position = (long) offset;
    require(offset == position && position >= 0);
    if ("entropy".equals(name)) {
      require(target.remaining() <= 65536);
      byte[] bytes = new byte[target.remaining()];
      entropy.nextBytes(bytes);
      target.put(bytes);
      return;
    }
    RandomAccessFile handle = name.startsWith("source:") || name.startsWith("staged:")
        ? projectFile(name) : files.get(name);
    require(handle != null);
    FileChannel channel = handle.getChannel();
    while (target.hasRemaining()) {
      int n = channel.read(target, position);
      require(n > 0);
      position += n;
    }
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
    String scope = digest(installation.getString("scope"));
    File directory = new File(root, scope);
    verified = engine.verifiedImages;
    owner = scope + key;
    File objects = new File(directory, "objects");
    JSONObject host = installation.getJSONObject("host");
    boolean trusted = false;
    for (int i = 0; i < hosts.length(); i++) {
      if (hosts.getString(i).equals(host.getString("sha256"))) trusted = true;
    }
    require(trusted);
    verify(bundled, host, "host");
    verify(bundled, installation.getJSONObject("kernel"), "kernel");
    verify(bundled, installation.getJSONObject("rootfs"), "root");
    boolean executing = "execute".equals(mode);
    if ("prepare".equals(mode) || (executing && "extend".equals(operation.getString("kind")))) {
      JSONArray packages = installation.getJSONArray("packages");
      for (int i = 0; i < packages.length(); i++) verify(objects, packages.getJSONObject(i), null);
    }
    boolean published = executing || ("probe".equals(mode) && installation.has("systemDigest"));
    File folder = new File(directory, "installations/" + key + (published ? "" : ".part"));
    File image = new File(folder, "system.img");
    long systemLength = "prepare".equals(mode) ? 0 : open("system", image, false).length();
    if (published) require(matches(files.get("system"), digest(installation.getString("systemDigest")), "system"));
    AtomicFile committed = null;
    if (executing) {
      File project = new File(directory, "projects/" + digest(operation.getString("project")));
      image = new File(project, "project.img");
      checkPath(project);
      snapshot = new WorkspaceSnapshot(project);
      JSONObject mount = operation.optJSONObject("mount");
      if (mount != null) {
        require("run".equals(operation.getString("kind")));
        sources = mount.getJSONArray("sources");
        require(sources.length() == mount.getJSONArray("entries").length());
        mount.remove("sources");
        if (mount.getBoolean("writable")) {
          exchange = new File(project, "exchange");
          checkPath(exchange);
          require(exchange.isDirectory());
        }
      }
      if (operation.optBoolean("compact")) {
        require(mount == null || mount.optBoolean("detached"));
        compactImage = new File(project, "compact.img");
      }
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
    // Old application code cannot silently turn an approved offline operation into an online one.
    boolean interactive = executing && ("run".equals(operation.getString("kind")) ||
        "install".equals(operation.getString("kind")) || "snapshot".equals(operation.getString("kind")));
    require(!interactive || operation.optInt("environmentVersion") == 1);
    JSONObject request = new JSONObject().put("mode", mode).put("installation", installation)
        .put("operation", operation).put("systemLength", systemLength).put("projectLength", cursor)
        .put("reuse", interactive);
    JSONObject response = new JSONObject(engine.run(host.getString("sha256"), request.toString(), this, interactive));
    if (interactive && "operation".equals(response.optString("error"))) {
      // No successful response, no cursor update and no reusable runtime.
      return new JSONObject().put("exitCode", JSONObject.NULL).put("stdout", "")
          .put("stderr", response.getString("message")).put("changes", new JSONArray());
    }
    require(response.getLong("length") == cursor);
    Object value = response.get("result");
    if (sources != null) require(((JSONObject) value).optJSONArray("changes") != null);
    require(!interactive || response.optInt("environmentVersion") == 1);
    journal.getFD().sync();
    if (committed != null && ((JSONObject) value).optInt("exitCode", -1) == 0) {
      // A coupled write is committed only by the file-library transaction. Until then
      // a fresh call opens the previous cursor and rejects this speculative warm state.
      JSONObject output = (JSONObject) value;
      JSONObject compact = output.optJSONObject("compaction");
      boolean coupled = sources != null && operation.getJSONObject("mount").optBoolean("deferCommit");
      if ((coupled && output.getJSONArray("changes").length() > 0) ||
          (compact != null && (coupled || compactImage != null))) {
        if (compact != null) {
          RandomAccessFile packed = projectFile("staged:" + compact.getInt("slot"));
          require(packed.length() == compact.getLong("length") && packed.length() < cursor);
          packed.getFD().sync();
          scratch = null; // Publication now owns the completed image.
        }
        output.put("pendingLength", cursor);
        reusable = interactive && response.optBoolean("reusable", false);
        return value;
      }
      byte[] marker = Long.toString(cursor).getBytes(StandardCharsets.UTF_8);
      FileOutputStream stream = committed.startWrite();
      try {
        stream.write(marker);
        require(!Thread.currentThread().isInterrupted());
        committed.finishWrite(stream);
      } catch (Exception error) {
        committed.failWrite(stream);
        throw error;
      }
      // AtomicFile can log a failed rename without throwing. Never retain an unpublished checkpoint.
      if (!Arrays.equals(committed.readFully(), marker)) throw new IOException("Unpublished workspace");
      if ("snapshot".equals(operation.getString("kind"))) snapshot.publish();
      reusable = interactive && response.optBoolean("reusable", false);
    }
    return value;
  }

  @Override public void close() {
    for (RandomAccessFile file : files.values()) {
      try { file.close(); } catch (IOException ignored) {}
    }
    if (snapshot != null) snapshot.close();
    if (scratch != null) scratch.delete();
  }
}
