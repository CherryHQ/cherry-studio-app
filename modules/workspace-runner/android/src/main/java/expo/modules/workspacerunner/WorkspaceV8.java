package expo.modules.workspacerunner;

import com.caoccao.javet.annotations.V8Function;
import com.caoccao.javet.enums.V8AwaitMode;
import com.caoccao.javet.interop.V8Host;
import com.caoccao.javet.interop.V8Runtime;
import com.caoccao.javet.interop.options.V8RuntimeOptions;
import com.caoccao.javet.values.V8Value;
import com.caoccao.javet.values.primitive.V8ValueBoolean;
import com.caoccao.javet.values.reference.V8ValueArrayBuffer;
import com.caoccao.javet.values.reference.V8ValueGlobalObject;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.SocketChannel;
import java.util.HashMap;
import java.util.Map;

public final class WorkspaceV8 implements AutoCloseable {
  // The serial worker owns the realm. Only cancellation can arrive from another thread.
  final Map<String, WorkspaceFiles.ImageStamp> verifiedImages = new HashMap<>();
  private V8Runtime current;
  private Bridge bridge;
  private String host;

  @FunctionalInterface
  public interface Exchange {
    String respond(String request) throws Exception;
  }
  // Assigned for the current command only on the worker, never stored in the guest.
  public Exchange exchange;
  boolean expectsGit;
  volatile WorkspaceGit git;

  void closeGit() {
    WorkspaceGit active = git;
    git = null;
    if (active != null) active.close();
  }

  public synchronized void cancel() {
    if (current != null) current.terminateExecution();
  }

  // Called on the owning worker after the job has settled. Keep the live kernel.
  public void collectIdle() {
    if (current != null) current.lowMemoryNotification();
  }

  public String run(String hostDigest, String request, WorkspaceFiles files,
                              boolean interactive) throws Exception {
    try {
      if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
      if (interactive && current != null && hostDigest.equals(host)) {
        bridge.files = files;
        V8ValueGlobalObject global = current.getGlobalObject();
        requireConnectionSupport(global);
        try (V8Value reply = global.invoke("workspaceResume", request)) {
          if (!(reply instanceof V8ValueBoolean)) throw new IOException("Invalid resume result");
          if (((V8ValueBoolean) reply).asBoolean()) return waitForResult(current);
        }
      }
      close();
      V8RuntimeOptions.V8_FLAGS.setMemorySaverMode(true);
      V8Runtime runtime = V8Host.getV8Instance().createV8Runtime();
      synchronized (this) { current = runtime; }
      if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
      host = hostDigest;
      bridge = new Bridge(this, runtime, files, interactive);
      V8ValueGlobalObject global = runtime.getGlobalObject();
      global.bind(bridge);
      runtime.getExecutor(files.hostSource()).executeVoid();
      requireConnectionSupport(global);
      global.invokeVoid("workspaceStart", request);
      return waitForResult(runtime);
    } finally {
      if (bridge != null) {
        bridge.close();
        bridge.files = null;
      }
    }
  }

  // A retained host can predate connections and silently run the command without one.
  private void requireConnectionSupport(V8ValueGlobalObject global) throws Exception {
    if (exchange != null && (!global.has("workspaceReply") || (expectsGit && !global.has("workspaceGitStream"))))
      throw new IOException("Workspace host does not support plugin connections");
  }

  private String waitForResult(V8Runtime runtime) throws Exception {
    V8ValueGlobalObject global = runtime.getGlobalObject();
    while (!Thread.currentThread().isInterrupted()) {
      String value = global.invokeString("workspaceTick");
      if (value == null) throw new IOException("Missing workspace response");
      if (value.startsWith("@")) {
        if (exchange == null) throw new IOException("No active connection");
        global.invokeVoid("workspaceReply", exchange.respond(value.substring(1)));
      } else if (!value.isEmpty()) return value;
      runtime.await(V8AwaitMode.RunNoWait);
      Thread.sleep(1);
    }
    throw new InterruptedException();
  }

  @Override public void close() throws Exception {
    V8Runtime runtime;
    synchronized (this) {
      runtime = current;
      current = null;
    }
    if (runtime == null) return;
    try {
      if (bridge != null) {
        bridge.close();
        runtime.getGlobalObject().unbind(bridge);
      }
    } finally {
      bridge = null;
      host = null;
      runtime.close();
    }
  }

  public static final class Bridge implements AutoCloseable {
    private final WorkspaceV8 owner;
    private final V8Runtime runtime;
    private WorkspaceFiles files;
    private final boolean online;
    private final Map<Integer, SocketChannel> sockets = new HashMap<>();
    private final ByteBuffer input = ByteBuffer.allocate(65536);
    private int sequence;

    Bridge(WorkspaceV8 owner, V8Runtime runtime, WorkspaceFiles files, boolean online) {
      this.owner = owner;
      this.runtime = runtime;
      this.files = files;
      this.online = online;
    }

    private static ByteBuffer view(V8ValueArrayBuffer data) {
      ByteBuffer buffer = data.getByteBuffer().duplicate();
      buffer.clear();
      return buffer;
    }

    private V8ValueArrayBuffer copy(ByteBuffer bytes) throws Exception {
      V8ValueArrayBuffer result = runtime.createV8ValueArrayBuffer(bytes.remaining());
      result.getByteBuffer().put(bytes);
      return result;
    }

    @V8Function public V8ValueArrayBuffer workspaceRead(String name, double offset, int length) throws Exception {
      if (files == null) throw new IOException("Idle workspace");
      if (length == 0 && "kernel".equals(name)) length = files.kernelLength();
      if (length <= 0 || length > 32 * 1024 * 1024) throw new IOException("Invalid read range");
      // FileChannel fills the engine's own buffer, including the initial Wasm image.
      V8ValueArrayBuffer result = runtime.createV8ValueArrayBuffer(length);
      try {
        files.read(name, offset, view(result));
        return result;
      } catch (Exception error) {
        result.close();
        throw error;
      }
    }

    @V8Function public String workspaceSnapshotInfo() {
      return files == null || files.snapshot == null ? "" : files.snapshot.info();
    }

    @V8Function public boolean workspaceLoadSnapshot(V8ValueArrayBuffer bytes, String pages) {
      return files != null && files.snapshot != null && files.snapshot.load(view(bytes), pages);
    }

    @V8Function public boolean workspaceSaveSnapshot(String metadata, V8ValueArrayBuffer bytes, String pages) {
      return files != null && files.snapshot != null && files.snapshot.save(metadata, view(bytes), pages);
    }

    @V8Function public boolean workspaceWrite(double offset, V8ValueArrayBuffer bytes) throws IOException {
      return files != null && files.write(offset, view(bytes));
    }

    @V8Function public double workspaceSourceSize(int slot) throws Exception {
      if (files == null) throw new IOException("Idle workspace");
      return files.sourceSize(slot);
    }

    @V8Function public boolean workspaceResize(int slot, double size) throws Exception {
      return files != null && files.resize(slot, size);
    }

    @V8Function public boolean workspaceStage(int slot, double offset, V8ValueArrayBuffer bytes) throws Exception {
      return files != null && files.stage(slot, offset, view(bytes));
    }

    @V8Function public String workspaceLookup(String host) {
      if (!online || files == null || Thread.currentThread().isInterrupted()) return "";
      StringBuilder addresses = new StringBuilder();
      try {
        for (InetAddress address : InetAddress.getAllByName(host)) {
          if (!(address instanceof Inet4Address)) continue;
          if (addresses.length() > 0) addresses.append(',');
          addresses.append(address.getHostAddress());
        }
      } catch (IOException error) {
        return "";
      }
      return addresses.toString();
    }

    @V8Function public int workspaceOpen(String host, int port) {
      if (!online || files == null || port < 1 || port > 65535 || Thread.currentThread().isInterrupted()) return 0;
      InetAddress address = android.system.Os.inet_pton(android.system.OsConstants.AF_INET, host);
      if (address == null) return 0;
      int id = ++sequence;
      try {
        SocketChannel client = SocketChannel.open();
        sockets.put(id, client);
        client.socket().connect(new InetSocketAddress(address, port), 15000);
        client.socket().setTcpNoDelay(true);
        client.configureBlocking(false);
        return id;
      } catch (IOException error) {
        workspaceClose(id);
        return 0;
      }
    }

    @V8Function public boolean workspaceSend(int id, V8ValueArrayBuffer data) {
      if (id == -1) return owner.git != null && owner.git.send(view(data));
      SocketChannel client = sockets.get(id);
      if (client == null) return false;
      try {
        ByteBuffer view = view(data);
        client.configureBlocking(true);
        while (view.hasRemaining()) client.write(view);
        client.configureBlocking(false);
        return true;
      } catch (IOException error) {
        workspaceClose(id);
        return false;
      }
    }

    @V8Function public V8ValueArrayBuffer workspaceReceive(int id) throws Exception {
      if (id == -1) {
        input.clear();
        if (owner.git == null) throw new IOException("No active Git transfer");
        if (owner.git.receive(input) < 0) return null;
        input.flip();
        return copy(input);
      }
      SocketChannel client = sockets.get(id);
      if (client == null) return null;
      try {
        input.clear();
        if (client.read(input) < 0) return null;
        input.flip();
        return copy(input);
      } catch (IOException error) {
        workspaceClose(id);
        return null;
      }
    }

    @V8Function public void workspaceEnd(int id) {
      SocketChannel client = sockets.get(id);
      if (client == null) return;
      try { client.shutdownOutput(); } catch (IOException error) { workspaceClose(id); }
    }

    @V8Function public void workspaceClose(int id) {
      if (id == -1) { owner.closeGit(); return; }
      SocketChannel client = sockets.remove(id);
      if (client != null) {
        try { client.close(); } catch (IOException ignored) {}
      }
    }

    @Override public void close() {
      owner.closeGit();
      for (int id : sockets.keySet().toArray(new Integer[0])) workspaceClose(id);
    }
  }
}
