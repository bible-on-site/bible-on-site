import Foundation
import TanahFeatureState
import XCTest

func makeMoedReadingUnit(sectionsJSON: String? = nil) async throws -> MoedUnit {
    let defaultSections = """
        [
          {"id":30,"label":"הפטרה לפי מנהג אשכנזים","position":2,"ranges":[
            {"id":31,"position":1,"perekIdStart":1,"pasukStart":2,"perekIdEnd":2,"pasukEnd":1}
          ]},
          {"id":10,"label":"הפטרה לפי מנהג ספרדים","position":1,"ranges":[
            {"id":12,"position":2,"perekIdStart":1,"pasukStart":1,"perekIdEnd":1,"pasukEnd":1},
            {"id":11,"position":1,"perekIdStart":1,"pasukStart":2,"perekIdEnd":2,"pasukEnd":1},
            {"id":13,"position":3,"perekIdStart":2,"pasukStart":3,"perekIdEnd":1,"pasukEnd":1}
          ]}
        ]
        """
    let json = """
        {"moadim":[{"id":50,"slug":"pesach","name":"פסח","annualOrder":3,"published":true,
        "sections":\(sectionsJSON ?? defaultSections),"articles":[{"id":9},{"id":8},{"id":7},{"id":9}]}]}
        """
    let catalog = MoadimCatalogService(
        cacheStore: MemoryJSONSnapshotStore(data: Data(json.utf8)),
        catalogueFetch: { throw OfflineShellTestError("network must not run") }
    )
    await xctAssertTrueAsync(await catalog.loadCached())
    let state = await catalog.currentState()
    return try XCTUnwrap(state.moadim.first)
}
