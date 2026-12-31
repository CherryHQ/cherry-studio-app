Pod::Spec.new do |s|
  s.name = 'WorkspaceRunner'
  s.version = '1.0.0'
  s.summary = 'Workspace runtime plugin host'
  s.description = 'Runs authenticated workspace plugins in a private JavaScriptCore context.'
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'JavaScriptCore', 'Network'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
