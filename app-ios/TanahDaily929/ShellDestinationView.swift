import SwiftUI
import TanahFeatureState

struct ShellDestinationView: View {
    let route: ShellRoute
    @ObservedObject var viewModel: ShellViewModel
    @State private var readerSource: String?

    var body: some View {
        VStack(spacing: 0) {
            navigationCapsule
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(title)
                        .font(.system(size: 32, weight: .bold))
                        .foregroundStyle(HomeColors.primaryText)
                    if let target = route.readerTarget {
                        readerProof(target)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text("יעד ניווט זמני")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(HomeColors.blue)
                        Text("הניווט, השחזור והנתיב כבר פעילים. תוכן המסך ייושם בפרוסת ההמשך.")
                            .font(.system(size: 15))
                            .foregroundStyle(HomeColors.primaryText.opacity(0.78))
                    }
                    .padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(HomeColors.cardSurface)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .accessibilityIdentifier("Phase2ScaffoldMarker")
                }
                .padding(22)
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .background(HomeColors.background)
        }
        .background(HomeColors.background.ignoresSafeArea())
        .task(id: route) {
            await loadReaderProof()
        }
    }

    private var navigationCapsule: some View {
        HStack(spacing: 8) {
            Button {
                viewModel.goBack()
            } label: {
                Image(systemName: "chevron.right")
                    .font(.system(size: 17, weight: .bold))
                    .frame(width: 50, height: 52)
            }
            .accessibilityLabel("חזרה")
            .accessibilityIdentifier("TopBarBackButton")
            .disabled(viewModel.navigationPath.isEmpty)

            Button {
                viewModel.goHome()
            } label: {
                Image(systemName: "house")
                    .font(.system(size: 18, weight: .bold))
                    .frame(width: 50, height: 52)
            }
            .accessibilityLabel("מסך הבית")
            .accessibilityIdentifier("TopBarHomeButton")
        }
        .foregroundStyle(HomeColors.blue)
        .padding(4)
        .background(HomeColors.searchSurface)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(HomeColors.border, lineWidth: 1))
        .padding(.horizontal, 22)
        .padding(.vertical, 8)
        .frame(maxWidth: 680, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(HomeColors.background)
    }

    private func readerProof(_ target: AppLinkTarget) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(readerSource ?? "פרק \(target.perekID)")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(HomeColors.primaryText)
            if let articleID = target.articleID {
                Text("מאמר \(articleID)")
                    .foregroundStyle(HomeColors.primaryText.opacity(0.75))
            }
            if let pasuk = target.pasukNumber {
                Text("פסוק \(pasuk)")
                    .foregroundStyle(HomeColors.primaryText.opacity(0.75))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("ReaderRouteProof")
    }

    private var title: String {
        switch route {
        case .preferences: return "העדפות"
        case .search: return "חיפוש"
        case .index: return "ניווט בתנ\"ך"
        case .calendar: return "לוח שנה"
        case .parashaList: return "פרשה על הפרק"
        case .masora: return "מסורה על הפרק"
        case .moadim: return "מועדים על הפרק"
        case .tanahpedia: return "תנכפדיה"
        case .authors: return "הרבנים הכותבים"
        case .dailyBulletin: return "עלון יומי"
        case .contact: return "יצירת קשר"
        case .donations: return "תרומות"
        case .terms: return "תנאי שימוש ופרטיות"
        case .calendarReader, .parashaReader, .masoraReader, .moedReader:
            return "תנ\"ך על הפרק"
        }
    }

    private func loadReaderProof() async {
        guard let target = route.readerTarget else {
            readerSource = nil
            return
        }
        do {
            let catalog = try await viewModel.services.catalogService.loadCatalog(
                todayDateNumber: viewModel.services.hebrewClock.todayDateNumber()
            )
            readerSource = catalog.perek(target.perekID)?.source
        } catch {
            readerSource = nil
        }
    }
}
