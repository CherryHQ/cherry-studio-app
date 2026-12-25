Pod::Spec.new do |s|
  s.name = 'FileMedia'
  s.version = '1.0.0'
  s.summary = 'Local image and video frame processing for Cherry Studio'
  s.description = 'Bounded still frame extraction and image compositing.'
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
