Pod::Spec.new do |s|
  s.name           = 'LiquidMaterial'
  s.version        = '1.0.0'
  s.summary        = 'Official iOS 26 scroll edge effects and optical material host for CherryUI'
  s.description    = 'Expo module binding UIKit UIScrollEdgeEffect, UIScrollEdgeElementContainerInteraction, and setContentScrollView on iOS 26+.'
  s.author         = 'Cherry Studio'
  s.homepage       = 'https://github.com/cherryhq/cherry-studio-app'
  s.platforms      = { :ios => '17.0' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
