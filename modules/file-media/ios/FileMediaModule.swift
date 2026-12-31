import ExpoModulesCore

public class FileMediaModule: Module {
  private let composer = VideoComposer()

  public func definition() -> ModuleDefinition {
    Name("FileMedia")
    AsyncFunction("videoInfo") { (uri: String) async throws -> [String: Double] in
      try await MediaRenderer.videoInfo(uri)
    }
    AsyncFunction("composeVideo") { (input: String, output: String) async throws -> Void in
      try await self.composer.compose(input, output: output)
    }
    AsyncFunction("cancelVideo") { (output: String) async -> Void in
      await self.composer.cancel(output)
    }
    OnDestroy { [composer] in
      Task { await composer.cancel() }
    }
    AsyncFunction("render") { (input: String, output: String) async throws -> Void in
      try await MediaRenderer.render(input, output: output)
    }
  }
}
