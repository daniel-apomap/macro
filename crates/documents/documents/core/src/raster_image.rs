//! Raster formats that the upstream Image block displays without conversion.

use shared_types::document::FileType;

/// Original file bytes are served as attachments; the browser decodes the image.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum RasterImage {
    /// Portable Network Graphics.
    Png,
    /// JPEG with the `jpg` extension.
    Jpg,
    /// JPEG with the `jpeg` extension.
    Jpeg,
    /// Graphics Interchange Format.
    Gif,
    /// WebP in a RIFF container.
    Webp,
}

impl RasterImage {
    /// Keep active documents such as SVG out of the raster transport.
    pub fn from_file_type(file_type: FileType) -> Option<Self> {
        match file_type {
            FileType::Png => Some(Self::Png),
            FileType::Jpg => Some(Self::Jpg),
            FileType::Jpeg => Some(Self::Jpeg),
            FileType::Gif => Some(Self::Gif),
            FileType::Webp => Some(Self::Webp),
            _ => None,
        }
    }

    /// Canonical type recorded in document metadata.
    pub fn file_type(self) -> FileType {
        match self {
            Self::Png => FileType::Png,
            Self::Jpg => FileType::Jpg,
            Self::Jpeg => FileType::Jpeg,
            Self::Gif => FileType::Gif,
            Self::Webp => FileType::Webp,
        }
    }

    /// Reject incorrect format declarations without decoding employee files in DSS.
    pub fn matches_header(self, bytes: &[u8]) -> bool {
        match self {
            Self::Png => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            Self::Jpg | Self::Jpeg => bytes.starts_with(&[0xff, 0xd8, 0xff]),
            Self::Gif => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            Self::Webp => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        }
    }
}
