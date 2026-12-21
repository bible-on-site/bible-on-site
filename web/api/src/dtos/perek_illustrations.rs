use async_graphql::SimpleObject;

/// One editorial illustration attached to a canonical perek. The metadata is
/// shared by the website and native apps; clients derive asset URLs from the
/// variant object keys rather than receiving environment-specific URLs.
#[derive(SimpleObject, Debug, Clone, PartialEq)]
pub struct PerekIllustration {
    pub id: i32,
    pub perek_id: i32,
    pub sort_order: i32,
    pub alt_text: String,
    pub caption: String,
    pub caption_markdown: Option<String>,
    pub description: Option<String>,
    pub credit: Option<String>,
    pub variants: Vec<PerekIllustrationVariant>,
}

/// One immutable S3 object variant of an editorial perek illustration.
#[derive(SimpleObject, Debug, Clone, PartialEq)]
pub struct PerekIllustrationVariant {
    pub role: String,
    pub format: String,
    pub width: i32,
    pub height: i32,
    pub s3_key: String,
    pub bytes: Option<i32>,
}
