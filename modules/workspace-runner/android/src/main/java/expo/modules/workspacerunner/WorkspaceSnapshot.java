package expo.modules.workspacerunner;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** Cache only. Keep compressed data and engine buffers off the React Native bridge. */
final class WorkspaceSnapshot implements AutoCloseable {
  private static final int CHUNK = 65536;
  private final File target;
  private final File pending;
  private FileInputStream source;
  private DataInputStream input;
  private boolean ready;

  WorkspaceSnapshot(File directory) {
    target = new File(directory, "snapshot");
    pending = new File(directory, "snapshot.part");
  }

  String info() {
    try {
      if (!target.isFile() || !target.getCanonicalFile().equals(target)) return "";
      source = new FileInputStream(target);
      input = new DataInputStream(new GZIPInputStream(new BufferedInputStream(source)));
      return input.readUTF();
    } catch (IOException ignored) {
      return "";
    }
  }

  // An empty map denotes a contiguous SDK encoding. Otherwise the transfer
  // walks only live chunks in the engine's sparse buffer, in address order.
  private static void transfer(ByteBuffer buffer, String pages, DataInputStream in,
                               DataOutputStream out) throws IOException {
    if (!pages.isEmpty() && pages.length() * (long) CHUNK != buffer.remaining())
      throw new IOException("Invalid snapshot page map");
    byte[] block = new byte[CHUNK];
    for (int index = 0; buffer.hasRemaining(); index++) {
      if (Thread.currentThread().isInterrupted()) throw new IOException("Interrupted");
      if (!pages.isEmpty() && pages.charAt(index) == '0') {
        buffer.position(buffer.position() + CHUNK);
        continue;
      }
      int size = Math.min(CHUNK, buffer.remaining());
      if (in != null) {
        in.readFully(block, 0, size);
        buffer.put(block, 0, size);
      } else {
        buffer.get(block, 0, size);
        out.write(block, 0, size);
      }
    }
  }

  boolean load(ByteBuffer buffer, String pages) {
    if (input == null) return false;
    try {
      transfer(buffer, pages, input, null);
      // Reading through EOF verifies the gzip checksum over both header and bytes.
      return input.read() == -1;
    } catch (IOException ignored) {
      return false;
    }
  }

  boolean save(String metadata, ByteBuffer buffer, String pages) {
    try {
      Files.deleteIfExists(pending.toPath());
      if (!pending.createNewFile()) return false;
      try (FileOutputStream file = new FileOutputStream(pending);
           GZIPOutputStream gzip = new GZIPOutputStream(new BufferedOutputStream(file, 65536), 65536);
           DataOutputStream output = new DataOutputStream(gzip)) {
        output.writeUTF(metadata);
        transfer(buffer, pages, null, output);
        gzip.finish();
        gzip.flush();
        file.getFD().sync();
      }
      ready = true;
      return true;
    } catch (IOException ignored) {
      return false;
    }
  }

  void publish() {
    if (!ready) return;
    try {
      Files.move(pending.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE,
          StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException ignored) {
      // The committed disk is still authoritative.
    }
  }

  @Override public void close() {
    if (input != null) {
      try { input.close(); } catch (IOException ignored) {}
    } else if (source != null) {
      try { source.close(); } catch (IOException ignored) {}
    }
    pending.delete();
  }
}
