Pod::Spec.new do |s|
  s.name = 'FileMedia'
  s.version = '1.0.0'
  s.summary = 'Local image and video processing for Cherry Studio'
  s.description = 'Still frame extraction, image compositing, and local movie export.'
  s.author = 'Cherry Studio'
  s.homepage = 'https://github.com/CherryHQ/cherry-studio-app'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'UIKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
