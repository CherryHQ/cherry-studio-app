package expo.modules.filemedia

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class FileMediaModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("FileMedia")
        AsyncFunction("videoInfo") Coroutine { uri: String ->
            withContext(Dispatchers.IO) { MediaRenderer.videoInfo(uri) }
        }
        AsyncFunction("render") Coroutine { input: String, output: String ->
            withContext(Dispatchers.IO) { MediaRenderer.render(input, output) }
        }
    }
}
