import ExpoModulesCore

struct TabBarMenuActionRecord: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var destructive: Bool = false
}

struct TabBarMenuItemRecord: Record {
  @Field var screenKey: String = ""
  @Field var actions: [TabBarMenuActionRecord] = []
}

public class TabBarMenuModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TabBarMenu")

    View(TabBarMenuView.self) {
      Events("onAction")

      Prop("enabled") { (view: TabBarMenuView, value: Bool) in
        view.isMenuEnabled = value
      }

      Prop("items") { (view: TabBarMenuView, value: [TabBarMenuItemRecord]) in
        view.updateItems(value)
      }
    }
  }
}
