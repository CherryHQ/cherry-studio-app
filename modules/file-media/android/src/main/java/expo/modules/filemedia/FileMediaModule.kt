package expo.modules.filemedia

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class FileMediaModule : Module() {
    private val composer = VideoComposer()

    override fun definition() = ModuleDefinition {
        Name("FileMedia")
        AsyncFunction("videoInfo") Coroutine { uri: String ->
            withContext(Dispatchers.IO) { MediaRenderer.videoInfo(uri) }
        }
        AsyncFunction("composeVideo") Coroutine { input: String, output: String ->
            composer.compose(requireNotNull(appContext.reactContext).applicationContext, input, output)
        }
        AsyncFunction("cancelVideo") Coroutine { output: String ->
            composer.cancel(output)
        }
        OnDestroy { composer.close() }
        AsyncFunction("render") Coroutine { input: String, output: String ->
            withContext(Dispatchers.IO) { MediaRenderer.render(input, output) }
        }
    }
}
