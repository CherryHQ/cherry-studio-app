import ExpoModulesCore

public class FileMediaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FileMedia")
    AsyncFunction("videoInfo") { (uri: String) async throws -> [String: Double] in
      try await MediaRenderer.videoInfo(uri)
    }
    AsyncFunction("render") { (input: String, output: String) async throws -> Void in
      try await MediaRenderer.render(input, output: output)
    }
  }
}
