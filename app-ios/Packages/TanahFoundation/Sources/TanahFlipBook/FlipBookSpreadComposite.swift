import SwiftUI

struct FlipBookSpreadComposite<Content: View>: View {
    let layoutDirection: FlipBookLayoutDirection
    let companion: Content
    let primary: Content

    var body: some View {
        HStack(spacing: 0) {
            if layoutDirection == .rightToLeft {
                companionPane
                Divider()
                primaryPane
            } else {
                primaryPane
                Divider()
                companionPane
            }
        }
        // The composite order is physical page placement, not text flow. Each
        // pane reapplies its own reading direction inside this LTR arrangement.
        .environment(\.layoutDirection, .leftToRight)
    }

    private var companionPane: some View {
        companion.frame(maxWidth: .infinity)
    }

    private var primaryPane: some View {
        primary.frame(maxWidth: .infinity)
    }
}
