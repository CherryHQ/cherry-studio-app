package expo.modules.backupstorage

import android.content.ContentValues
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Process
import android.provider.MediaStore
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val backupProcessId = UUID.randomUUID().toString()
private val controlLock = Any()

class BackupStorageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackupStorage")
    Function("processId") { backupProcessId }
    Function("unlinkCacheFile") { components: List<String> -> unlinkCacheFile(components) }
    AsyncFunction("restartAfterRestore") {
      val context = requireNotNull(appContext.reactContext).applicationContext
      check(context.packageManager.getLaunchIntentForPackage(context.packageName) != null) {
        "Could not find the app launch activity"
      }
      context.startActivity(
        Intent(context, BackupRestartActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          .putExtra(EXTRA_ORIGINAL_PROCESS_ID, Process.myPid())
      )
    }
    Function("readControl") { documentUri: String ->
      synchronized(controlLock) {
        val file = controlFile(documentUri)
        if (!file.exists()) null else {
          require(file.length() <= 16384) { "Invalid storage control record" }
          file.readText(Charsets.UTF_8)
        }
      }
    }
    Function("writeControl") { documentUri: String, value: String ->
      synchronized(controlLock) {
        val bytes = value.toByteArray(Charsets.UTF_8)
        require(bytes.size <= 16384) { "Invalid storage control record" }
        val file = controlFile(documentUri)
        val parent = requireNotNull(file.parentFile)
        check(parent.isDirectory || parent.mkdirs()) { "Could not create control directory" }
        val temporary = File(parent, "state.tmp")
        FileOutputStream(temporary).use { stream ->
          stream.write(bytes)
          stream.fd.sync()
        }
        Os.rename(temporary.path, file.path)
        flush(parent)
        flush(requireNotNull(parent.parentFile))
      }
    }
    // Plain AsyncFunctions share one serial thread with every Expo module.
    AsyncFunction("sealDirectory") Coroutine { uri: String ->
      withContext(Dispatchers.IO) {
        val root = privateFile(uri)
        seal(root)
        flush(requireNotNull(root.parentFile))
      }
    }
    AsyncFunction("saveToDownloads") Coroutine { sourceUri: String, filename: String ->
      withContext(Dispatchers.IO) {
        saveToDownloads(sourceUri, filename)
      }
    }
  }

  private fun unlinkCacheFile(components: List<String>): Double? {
    require(components.isNotEmpty())
    return try {
      var file = appContext.cacheDirectory
      for ((index, name) in components.withIndex()) {
        require(name.isNotEmpty() && name != "." && name != ".." &&
          '/' !in name && '\\' !in name && '\u0000' !in name)
        file = File(file, name)
        if (index < components.lastIndex) {
          require(OsConstants.S_ISDIR(Os.lstat(file.path).st_mode)) { "Expected a cache directory" }
        }
      }
      val info = Os.lstat(file.path)
      require(OsConstants.S_ISREG(info.st_mode)) { "Expected a regular cache file" }
      // remove(3) never descends into a directory substituted after lstat.
      Os.remove(file.path)
      info.st_size.toDouble()
    } catch (error: ErrnoException) {
      if (error.errno == OsConstants.ENOENT) null else throw error
    }
  }

  private fun saveToDownloads(sourceUri: String, filename: String): String {
    val source = privateFile(sourceUri)
    require(source.isFile) { "Backup archive does not exist" }
    val safeName = sanitizeZipFilename(filename.ifBlank { source.name })
    val context = requireNotNull(appContext.reactContext).applicationContext

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = context.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
        put(MediaStore.MediaColumns.MIME_TYPE, "application/zip")
        put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        put(MediaStore.MediaColumns.IS_PENDING, 1)
      }
      val itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        ?: throw IOException("Could not create backup entry in Downloads")
      try {
        val stream = resolver.openOutputStream(itemUri, "w")
          ?: throw IOException("Could not open Downloads output stream")
        stream.use { output ->
          source.inputStream().use { input ->
            input.copyTo(output, 64 * 1024)
            output.flush()
          }
        }
        val complete = ContentValues().apply {
          put(MediaStore.MediaColumns.IS_PENDING, 0)
        }
        resolver.update(itemUri, complete, null, null)
        return itemUri.toString()
      } catch (error: Throwable) {
        runCatching { resolver.delete(itemUri, null, null) }
        throw error
      }
    }

    @Suppress("DEPRECATION")
    val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    check(downloadsDir.isDirectory || downloadsDir.mkdirs()) {
      "Could not access Downloads directory"
    }
    val target = uniqueFile(downloadsDir, safeName)
    val temporary = File(downloadsDir, ".cherry-backup-${UUID.randomUUID()}.tmp")
    try {
      FileOutputStream(temporary).use { output ->
        source.inputStream().use { input ->
          input.copyTo(output, 64 * 1024)
          output.flush()
          output.fd.sync()
        }
      }
      if (!temporary.renameTo(target)) {
        throw IOException("Could not finalize backup in Downloads")
      }
    } catch (error: Throwable) {
      temporary.delete()
      throw error
    }
    MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("application/zip"), null)
    return Uri.fromFile(target).toString()
  }

  private fun sanitizeZipFilename(raw: String): String {
    val trimmed = raw.trim()
    require(trimmed.isNotEmpty() && trimmed != "." && trimmed != "..") {
      "Invalid backup filename"
    }
    require(trimmed.none { ch -> ch == '/' || ch == '\\' || ch.code < 0x20 || ch.code == 0x7f }) {
      "Invalid characters in backup filename"
    }
    require(trimmed.endsWith(".zip", ignoreCase = true)) {
      "Backup filename must end with .zip"
    }
    return trimmed
  }

  private fun uniqueFile(directory: File, filename: String): File {
    val initial = File(directory, filename)
    if (!initial.exists()) return initial
    val dotIndex = filename.lastIndexOf('.')
    val stem = if (dotIndex > 0) filename.substring(0, dotIndex) else filename
    val ext = if (dotIndex > 0) filename.substring(dotIndex) else ""
    var index = 1
    while (true) {
      val candidate = File(directory, "$stem ($index)$ext")
      if (!candidate.exists()) return candidate
      index++
    }
  }

  private fun controlFile(documentUri: String) = File(privateFile(documentUri), "storage-control/state.json")

  private fun privateFile(uri: String): File {
    val parsed = Uri.parse(uri)
    require(parsed.scheme == "file") { "Expected a private file URL" }
    val file = File(requireNotNull(parsed.path)).absoluteFile
    val context = requireNotNull(appContext.reactContext)
    val root = File(context.applicationInfo.dataDir).canonicalPath + File.separator
    require(file.canonicalPath.startsWith(root)) {
      "Path is outside private storage or contains a symlink"
    }
    return file.canonicalFile
  }

  private fun seal(file: File) {
    require(file.absolutePath == file.canonicalPath) { "Symlinks are not supported" }
    if (file.isDirectory) {
      val children = requireNotNull(file.listFiles()) { "Could not list storage directory" }
      children.forEach { seal(it) }
    } else {
      require(file.isFile) { "Unsupported storage entry" }
    }
    flush(file)
  }

  private fun flush(file: File) {
    val descriptor = Os.open(file.path, OsConstants.O_RDONLY, 0)
    try { Os.fsync(descriptor) } finally { Os.close(descriptor) }
  }
}
