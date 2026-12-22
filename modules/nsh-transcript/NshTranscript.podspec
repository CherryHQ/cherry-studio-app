Pod::Spec.new do |s|
  s.name = 'NshTranscript'
  s.version = '1.0.0'
  s.summary = 'Embedded NSH transcript for Cherry development clients'
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = 'ios/**/*.swift'
  s.preserve_paths = '.cache/ios/**/*'
  s.vendored_frameworks = '.cache/ios/NativeShell.{framework,xcframework}'
  s.resource_bundles = { 'CherryNshTranscript' => ['.cache/ios/assets/cherry-nsh/*'] }
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
