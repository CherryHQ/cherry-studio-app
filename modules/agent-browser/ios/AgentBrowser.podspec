Pod::Spec.new do |s|
  s.name = 'AgentBrowser'
  s.version = '1.0.0'
  s.summary = 'Isolated web tasks'
  s.description = 'Task scoped browser with manual control.'
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WebKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
