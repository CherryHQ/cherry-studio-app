import ExpoModulesCore

public class FileMediaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FileMedia")
    AsyncFunction("render") { (input: String, output: String) async throws -> Void in
      try await MediaRenderer.render(input, output: output)
    }
  }
}
