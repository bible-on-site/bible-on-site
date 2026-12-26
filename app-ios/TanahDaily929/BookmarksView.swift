import SwiftUI
import TanahFeatureState

struct BookmarksView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var editingID: Int?
    @State private var draftName = ""
    @State private var pendingDeletion: BookmarkRow?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("הקישו על סימניה כדי לפתוח את הפרק. אפשר לתת שם משלכם או להשאיר את מקור הפרק.")
                    .font(AppTypography.font(.footnote))
                    .foregroundStyle(.secondary)
                if viewModel.bookmarkRows.isEmpty {
                    emptyState
                } else {
                    ForEach(viewModel.bookmarkRows, content: rowView)
                }
            }
            .padding(16)
            .frame(maxWidth: 680)
            .frame(maxWidth: .infinity)
        }
        .environment(\.layoutDirection, .rightToLeft)
        .task(id: viewModel.bookmarkRows.isEmpty) {
            await viewModel.loadBookmarkSources()
        }
        .alert(item: $pendingDeletion) { row in
            let label = row.hasCustomName ? "\(row.customName) (\(row.source))" : row.source
            return Alert(
                title: Text("מחיקת סימניה"),
                message: Text("הסימניה \"\(label)\" תימחק."),
                primaryButton: .destructive(Text("מחיקה")) { viewModel.deleteBookmark(row.perekID) },
                secondaryButton: .cancel(Text("ביטול"))
            )
        }
    }

    private var emptyState: some View {
        VStack(spacing: 8) {
            Image(systemName: "bookmark")
                .font(.largeTitle)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text("אין סימניות עדיין")
                .font(AppTypography.font(.headline))
                .accessibilityIdentifier("BookmarksEmptyLabel")
            Text("שמרו סימניה בסרגל הקריאה כדי לחזור לפרק בקלות")
                .font(AppTypography.font(.subheadline))
                .foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center)
        .padding(.vertical, 48)
        .frame(maxWidth: .infinity)
    }

    private func rowView(_ row: BookmarkRow) -> some View {
        HStack(spacing: 4) {
            if editingID == row.perekID {
                renameEditor(for: row)
            } else {
                openButton(for: row)
                actionButton(
                    "שינוי שם", icon: "pencil", identifier: "BookmarkRename_\(row.perekID)"
                ) {
                    draftName = row.customName
                    editingID = row.perekID
                }
                actionButton(
                    "מחיקה", icon: "trash", identifier: "BookmarkDelete_\(row.perekID)", role: .destructive
                ) {
                    pendingDeletion = row
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(HomeColors.cardSurface, in: RoundedRectangle(cornerRadius: 10))
    }

    private func openButton(for row: BookmarkRow) -> some View {
        Button {
            viewModel.activate(route: .calendarReader(.calendar(perekID: row.perekID)))
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.displayTitle).font(AppTypography.font(.headline))
                if row.hasCustomName {
                    Text(row.source).font(AppTypography.font(.footnote)).foregroundStyle(.secondary)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("BookmarkOpen_\(row.perekID)")
    }

    @ViewBuilder
    private func renameEditor(for row: BookmarkRow) -> some View {
        TextField(row.source, text: $draftName)
            .textFieldStyle(.roundedBorder)
            .submitLabel(.done)
            .onSubmit { saveName(for: row) }
            .accessibilityLabel("שם הסימניה: \(row.source)")
            .accessibilityIdentifier("BookmarkNameEditor_\(row.perekID)")
        actionButton(
            "שמירת שם הסימניה", icon: "checkmark", identifier: "BookmarkNameSave_\(row.perekID)"
        ) {
            saveName(for: row)
        }
        actionButton(
            "ביטול שינוי השם", icon: "xmark", identifier: "BookmarkNameCancel_\(row.perekID)"
        ) {
            editingID = nil
        }
    }

    private func saveName(for row: BookmarkRow) {
        viewModel.renameBookmark(row.perekID, customName: draftName)
        editingID = nil
    }

    private func actionButton(
        _ title: String, icon: String, identifier: String, role: ButtonRole? = nil, action: @escaping () -> Void
    ) -> some View {
        Button(role: role, action: action) {
            Image(systemName: icon)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .foregroundStyle(role == .destructive ? Color.red : HomeColors.blue)
        .accessibilityLabel(title)
        .accessibilityIdentifier(identifier)
    }
}
