import Foundation
import TanahFeatureState

func makeArticleDetailResponse(body: String, lead: String = "Lead") throws -> ArticleByIdOperation.ResponseData {
    let json = """
        {"articleById":{"id":7,"perekId":1,"authorId":1,"abstract":"\(lead)",
        "articleContent":"\(body)","name":"Full title","priority":1,"progressUnits":[]}}
        """
    return try JSONDecoder().decode(ArticleByIdOperation.ResponseData.self, from: Data(json.utf8))
}
