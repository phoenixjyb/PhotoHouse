//! Isolated renderer for approved Family thumbnail jobs.
use fast_image_resize::{images::Image, PixelType, Resizer};
use image::codecs::{jpeg::JpegDecoder, png::PngDecoder};
use image::{ColorType, DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, RgbImage};
use jpeg_encoder::{ColorType as JpegColor, Encoder, SamplingFactor};
use moxcms::{ColorProfile, Layout, RenderingIntent, TransformOptions};
use std::error::Error;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

const MAX_PIXELS: u64 = 64_000_000;
const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;
const MAX_ICC_BYTES: usize = 1024 * 1024;

fn decode(mut decoder: impl ImageDecoder) -> Result<DynamicImage> {
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err("pixel_budget".into());
    }
    if !matches!(
        decoder.color_type(),
        ColorType::L8 | ColorType::La8 | ColorType::Rgb8 | ColorType::Rgba8
    ) {
        return Err("unsupported_pixel_format".into());
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_PIXELS * 4);
    decoder.set_limits(limits)?;
    let icc = decoder.icc_profile()?.filter(|profile| !profile.is_empty());
    if icc
        .as_ref()
        .is_some_and(|profile| profile.len() > MAX_ICC_BYTES)
    {
        return Err("icc_profile_budget".into());
    }
    let orientation = decoder.orientation()?;
    let mut pixels = DynamicImage::from_decoder(decoder)?;
    pixels.apply_orientation(orientation);
    match icc {
        Some(profile) => convert_srgb(pixels, &profile),
        None => Ok(pixels),
    }
}

fn convert_srgb(pixels: DynamicImage, profile: &[u8]) -> Result<DynamicImage> {
    let source_layout = match pixels.color() {
        ColorType::L8 => Layout::Gray,
        ColorType::La8 => Layout::GrayAlpha,
        ColorType::Rgb8 => Layout::Rgb,
        ColorType::Rgba8 => Layout::Rgba,
        _ => return Err("unsupported_pixel_format".into()),
    };
    let has_alpha = pixels.color().has_alpha();
    let target_layout = if has_alpha { Layout::Rgba } else { Layout::Rgb };
    let (width, height) = (pixels.width(), pixels.height());
    let mut output = vec![0; (width as usize) * (height as usize) * if has_alpha { 4 } else { 3 }];
    let transform = ColorProfile::new_from_slice(profile)?.create_transform_8bit(
        source_layout,
        &ColorProfile::new_srgb(),
        target_layout,
        TransformOptions {
            rendering_intent: RenderingIntent::Perceptual,
            ..Default::default()
        },
    )?;
    transform.transform(pixels.as_bytes(), &mut output)?;
    let converted = if has_alpha {
        image::RgbaImage::from_raw(width, height, output).map(DynamicImage::ImageRgba8)
    } else {
        RgbImage::from_raw(width, height, output).map(DynamicImage::ImageRgb8)
    };
    converted.ok_or_else(|| "icc_transform_output".into())
}

fn read_source(source: &Path) -> Result<DynamicImage> {
    let info = fs::symlink_metadata(source)?;
    if !info.is_file() || info.len() == 0 || info.len() > MAX_SOURCE_BYTES {
        return Err("source_size_or_type".into());
    }
    let reader = ImageReader::open(source)?.with_guessed_format()?;
    match reader.format() {
        Some(ImageFormat::Jpeg) => decode(JpegDecoder::new(reader.into_inner())?),
        Some(ImageFormat::Png) => {
            let decoder = PngDecoder::new(reader.into_inner())?;
            if decoder.is_apng()? {
                return Err("animation_profile".into());
            }
            decode(decoder)
        }
        _ => Err("photo_format_profile".into()),
    }
}

fn flatten_over_black(pixels: DynamicImage) -> RgbImage {
    if !pixels.color().has_alpha() {
        return pixels.into_rgb8();
    }
    let rgba = pixels.into_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [red, green, blue, alpha] = rgba.get_pixel(x, y).0;
        let product = |value| ((u16::from(value) * u16::from(alpha) + 127) / 255) as u8;
        image::Rgb([product(red), product(green), product(blue)])
    })
}

fn thumbnail_size(width: u32, height: u32, edge: u32) -> (u32, u32) {
    if width.max(height) <= edge {
        return (width, height);
    }
    let factor = f64::from(edge) / f64::from(width.max(height));
    let bound_width = (f64::from(width) * factor).floor().max(1.0);
    let bound_height = (f64::from(height) * factor).floor().max(1.0);
    let aspect = f64::from(width) / f64::from(height);
    let nearest_aspect = |ideal: f64, error: &dyn Fn(f64) -> f64| {
        let floor = ideal.floor();
        let ceil = ideal.ceil();
        if error(ceil) < error(floor) {
            ceil
        } else {
            floor
        }
        .max(1.0) as u32
    };
    if bound_width / bound_height >= aspect {
        let fitted_width = nearest_aspect(bound_height * aspect, &|n| {
            (aspect - n / bound_height).abs()
        });
        (fitted_width, bound_height as u32)
    } else {
        let fitted_height = nearest_aspect(bound_width / aspect, &|n| {
            if n == 0.0 {
                0.0
            } else {
                (aspect - bound_width / n).abs()
            }
        });
        (bound_width as u32, fitted_height)
    }
}

fn render(source: &Path, output: &Path) -> Result<()> {
    let rgb = flatten_over_black(read_source(source)?);
    let (width, height) = rgb.dimensions();
    let input = Image::from_vec_u8(width, height, rgb.into_raw(), PixelType::U8x3)?;
    let mut resizer = Resizer::new();
    for edge in [256, 1024] {
        let (out_width, out_height) = thumbnail_size(width, height, edge);
        let resized;
        let bytes = if (out_width, out_height) == (width, height) {
            input.buffer()
        } else {
            resized = {
                let mut result = Image::new(out_width, out_height, PixelType::U8x3);
                resizer.resize(&input, &mut result, None)?;
                result
            };
            resized.buffer()
        };
        let mut jpeg = Vec::new();
        let mut encoder = Encoder::new(&mut jpeg, 86);
        encoder.set_sampling_factor(SamplingFactor::F_2_2);
        encoder.encode(
            bytes,
            out_width.try_into()?,
            out_height.try_into()?,
            JpegColor::Rgb,
        )?;
        if jpeg.len() > MAX_OUTPUT_BYTES {
            return Err("preview_size".into());
        }
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(output.join(format!("{edge}.jpg")))?;
        file.write_all(&jpeg)?;
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let result = match args.as_slice() {
        [source, output] => render(Path::new(source), Path::new(output)),
        _ => Err("expected SOURCE and existing OUTPUT_DIRECTORY".into()),
    };
    match result {
        Ok(()) => {
            println!("{{}}");
            std::process::ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("thumbnail render failed: {error}");
            std::process::ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::thumbnail_size;

    #[test]
    fn matches_pillow_dimensions_and_does_not_enlarge_small_inputs() {
        assert_eq!(thumbnail_size(6000, 4000, 256), (255, 170));
        assert_eq!(thumbnail_size(1500, 2000, 1024), (768, 1024));
        assert_eq!(thumbnail_size(48, 32, 256), (48, 32));
        assert_eq!(thumbnail_size(1, 900, 256), (1, 256));
    }
}
