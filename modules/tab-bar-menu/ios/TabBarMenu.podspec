Pod::Spec.new do |s|
  s.name             = 'TabBarMenu'
  s.version          = '1.0.0'
  s.summary          = 'Native iOS UITabBar long-press context menu bridge'
  s.description      = 'Expo module view that attaches a UIContextMenuInteraction to the enclosing UITabBarController tab bar so pinned tabs can be unpinned or reordered in place.'
  s.author           = 'Cherry Studio'
  s.homepage         = 'https://github.com/cherryhq/cherry-studio-app'
  s.platforms        = { :ios => '17.0' }
  s.source           = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift}"
end
