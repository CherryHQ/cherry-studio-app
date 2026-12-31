package expo.modules.filemedia

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

// Transformer and the active export have a single owner on the main looper.
@androidx.annotation.OptIn(UnstableApi::class)
internal class VideoComposer {
    private class Export(val output: String) : Transformer.Listener {
        val finished = CompletableDeferred<Unit>()

        override fun onCompleted(composition: Composition, exportResult: ExportResult) {
            finished.complete(Unit)
        }

        override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
            finished.completeExceptionally(exportException)
        }

        fun stop() {
            finished.completeExceptionally(IllegalStateException("Export stopped"))
        }
    }

    private var active: Export? = null

    suspend fun cancel(output: String) = withContext(Dispatchers.Main.immediate) {
        active?.takeIf { it.output == output }?.stop()
        Unit
    }

    fun close() {
        Handler(Looper.getMainLooper()).post { active?.stop() }
    }

    suspend fun compose(context: Context, input: String, output: String) = withContext(Dispatchers.Main.immediate) {
        check(active == null)
        val export = Export(output)
        active = export
        try {
            val (composition, target) = withContext(Dispatchers.IO) {
                val target = localFile(output)
                require(target.startsWith(context.cacheDir.canonicalFile) && target.extension == "mp4" && !target.exists())
                buildComposition(JSONObject(input)) to target
            }
            if (export.finished.isCompleted) return@withContext export.finished.await()
            val transformer = Transformer.Builder(context)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .addListener(export)
                .build()
            try {
                transformer.start(composition, target.path)
                export.finished.await()
            } finally {
                // Cancellation does not trigger Transformer.Listener.
                if (!export.finished.isCompleted || export.finished.isCancelled) transformer.cancel()
            }
        } finally {
            active = null
        }
    }

    private fun localFile(value: String): File {
        val uri = Uri.parse(value)
        require(uri.scheme == "file" && uri.authority.isNullOrEmpty())
        return File(requireNotNull(uri.path)).canonicalFile
    }

    private fun buildComposition(job: JSONObject): Composition {
        val width = job.getInt("width")
        val height = job.getInt("height")
        require(width in 1..1920 && height in 1..1920)
        val layout = when (job.getString("fit")) {
            "contain" -> Presentation.LAYOUT_SCALE_TO_FIT
            "cover" -> Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP
            else -> error("Invalid fit")
        }
        val clips = job.getJSONArray("clips")
        require(clips.length() > 0)
        var includeAudio = false
        val items = List(clips.length()) { index ->
            val clip = clips.getJSONObject(index)
            val source = localFile(clip.getString("uri"))
            val start = clip.getLong("inMs")
            val end = clip.getLong("outMs")
            require(source.isFile && start >= 0 && end > start)
            val muted = clip.getBoolean("muted")
            if (!muted && clip.getBoolean("hasAudio")) includeAudio = true
            val trim = MediaItem.ClippingConfiguration.Builder().setStartPositionMs(start).setEndPositionMs(end).build()
            val item = MediaItem.Builder().setUri(Uri.fromFile(source)).setClippingConfiguration(trim).build()
            val presentation = Presentation.createForWidthAndHeight(width, height, layout)
            EditedMediaItem.Builder(item)
                .setRemoveAudio(muted)
                .setEffects(Effects(emptyList(), listOf(presentation)))
                .build()
        }
        // Declaring the audio track lets Media3 insert silence for muted and silent clips.
        val sequence = if (includeAudio) EditedMediaItemSequence.withAudioAndVideoFrom(items)
            else EditedMediaItemSequence.withVideoFrom(items)
        return Composition.Builder(sequence)
            .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
            .build()
    }
}
