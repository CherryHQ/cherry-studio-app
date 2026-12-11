Pod::Spec.new do |s|
  s.name = 'StoreBilling'
  s.version = '1.0.0'
  s.summary = 'Native App Store subscription billing'
  s.description = s.summary
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.source = { git: '' }
  s.platforms = { :ios => '17.0' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'StoreKit', 'UIKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
