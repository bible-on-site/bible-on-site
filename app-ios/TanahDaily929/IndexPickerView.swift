import SwiftUI
import TanahFeatureState

struct IndexPickerView: View {
    @ObservedObject var viewModel: ShellViewModel
    @State private var pickerModel: PerekIndexPickerModel?
    @State private var loadFailed = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        sheetNavigation
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("PerekPickerPopup")
            .task {
                await loadCatalog()
            }
    }

    @ViewBuilder
    private var sheetNavigation: some View {
        if #available(iOS 16.0, *) {
            NavigationStack {
                navigationContent
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
        } else {
            NavigationView {
                navigationContent
            }
            .navigationViewStyle(.stack)
        }
    }

    private var navigationContent: some View {
        content
            .navigationTitle("בחירת פרק")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("בטל") {
                        viewModel.indexPickerPresented = false
                    }
                    .accessibilityIdentifier("PerekPickerCancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("בחר") {
                        if let selected = pickerModel?.selectedPerekID {
                            viewModel.selectIndexedPerek(selected)
                        }
                    }
                    .disabled(pickerModel?.selectedPerekID == nil)
                    .accessibilityIdentifier("PerekPickerConfirm")
                }
            }
            .background(HomeColors.background)
    }

    @ViewBuilder
    private var content: some View {
        if let pickerModel {
            if dynamicTypeSize.isAccessibilitySize {
                accessiblePickerContent(pickerModel)
            } else {
                pickerContent(pickerModel)
            }
        } else if loadFailed {
            failureContent
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func accessiblePickerContent(_ model: PerekIndexPickerModel) -> some View {
        Form {
            Picker(
                "קטגוריה",
                selection: Binding(get: { model.selectedGroupID }, set: { pickerModel?.selectGroup($0) })
            ) {
                ForEach(PerekIndexPickerModel.groups, id: \.id) { group in
                    Text(group.title).tag(group.id)
                }
            }
            .accessibilityIdentifier("AccessiblePickerGroup")
            Picker(
                "ספר",
                selection: Binding(
                    get: { model.selectedSeferID }, set: { if let id = $0 { pickerModel?.selectSefer(id) } })
            ) {
                ForEach(model.sefarim, id: \.seferID) { sefer in
                    Text(sefer.displayName).tag(Optional(sefer.seferID))
                }
            }
            .accessibilityIdentifier("AccessiblePickerSefer")
            Picker(
                "פרק",
                selection: Binding(
                    get: { model.selectedPerekID }, set: { if let id = $0 { pickerModel?.selectPerek(id) } })
            ) {
                ForEach(model.perakim, id: \.perekID) { perek in
                    Text(perek.displayText).tag(Optional(perek.perekID))
                }
            }
            .accessibilityIdentifier("AccessiblePickerPerek")
        }
        .pickerStyle(.menu)
    }

    private func pickerContent(_ model: PerekIndexPickerModel) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                columnHeader("קטגוריה")
                    .frame(width: 86)
                columnHeader("ספר")
                    .frame(maxWidth: .infinity)
                columnHeader("פרק")
                    .frame(width: 76)
            }
            HStack(alignment: .top, spacing: 6) {
                groupColumn(model)
                    .frame(width: 86)
                seferColumn(model)
                    .frame(maxWidth: .infinity)
                perekColumn(model)
                    .frame(width: 76)
            }
            .frame(maxHeight: .infinity)
        }
        .padding(8)
    }

    private func columnHeader(_ title: String) -> some View {
        Text(title)
            .font(AppTypography.font(.caption))
            .foregroundStyle(Color.secondary)
            .frame(maxWidth: .infinity)
    }

    private func groupColumn(_ model: PerekIndexPickerModel) -> some View {
        pickerList {
            ForEach(PerekIndexPickerModel.groups, id: \.id) { group in
                selectableRow(
                    title: group.title,
                    selected: model.selectedGroupID == group.id,
                    automationID: "PickerGroupItem"
                ) {
                    pickerModel?.selectGroup(group.id)
                }
            }
        }
        .accessibilityIdentifier("PerekPickerGroupList")
    }

    private func seferColumn(_ model: PerekIndexPickerModel) -> some View {
        pickerList {
            ForEach(model.sefarim, id: \.seferID) { sefer in
                selectableRow(
                    title: sefer.displayName,
                    selected: model.selectedSeferID == sefer.seferID,
                    automationID: "PickerSeferItem"
                ) {
                    pickerModel?.selectSefer(sefer.seferID)
                }
            }
        }
        .accessibilityIdentifier("PerekPickerSeferList")
    }

    private func perekColumn(_ model: PerekIndexPickerModel) -> some View {
        pickerList {
            ForEach(model.perakim, id: \.perekID) { perek in
                selectableRow(
                    title: perek.displayText,
                    selected: model.selectedPerekID == perek.perekID,
                    automationID: "PickerPerekItem"
                ) {
                    pickerModel?.selectPerek(perek.perekID)
                }
            }
        }
        .accessibilityIdentifier("PerekPickerPerekList")
    }

    private func pickerList<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        ScrollView {
            LazyVStack(spacing: 0, content: content)
        }
        .background(Color(uiColor: .secondarySystemBackground))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func selectableRow(
        title: String,
        selected: Bool,
        automationID: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(AppTypography.font(.subheadline))
                .foregroundStyle(selected ? Color.white : HomeColors.primaryText)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 8)
        }
        .buttonStyle(SelectableRowButtonStyle(selected: selected))
        .accessibilityIdentifier(automationID)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var failureContent: some View {
        VStack(spacing: 12) {
            Text("לא ניתן לטעון את רשימת הפרקים")
                .foregroundStyle(HomeColors.primaryText)
            Button("ניסיון נוסף") {
                loadFailed = false
                Task {
                    await loadCatalog()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func loadCatalog() async {
        guard pickerModel == nil else {
            return
        }
        do {
            let catalog = try await viewModel.services.catalogService.loadCatalog(
                todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
            )
            let featuredPerekID: Int?
            if case .resolved(let presentation) = viewModel.homeState {
                featuredPerekID = presentation.perekID
            } else {
                featuredPerekID = nil
            }
            pickerModel = PerekIndexPickerModel(
                entries: catalog.entries,
                preselectedPerekID: featuredPerekID
            )
        } catch {
            loadFailed = true
        }
    }
}

struct SelectableRowButtonStyle: ButtonStyle {
    let selected: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .frame(maxWidth: .infinity, minHeight: 45)
            .background(selected ? HomeColors.blue : Color.clear)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.65 : 1)
    }
}
