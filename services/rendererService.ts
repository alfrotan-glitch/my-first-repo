

import { VideoOptions, StoryboardScene, RenderProgressCallback } from '../types';

// These globals are loaded by the script tags in index.html.
// We will access them "just-in-time" inside the functions to avoid race conditions on module load.

let ffmpeg: any = null;

const GOOGLE_FONTS_BASE_URL = 'https://raw.githubusercontent.com/google/fonts/main/ofl/';

// Defines the available font styles and their locations in the Google Fonts repository.
// This allows for dynamic font loading based on user selection.
const FONT_STYLES: Record<string, {
    regular: string;
    bold: string;
    italic?: string;
    boldItalic?: string;
    path: string;
}> = {
    Roboto: {
        regular: 'Roboto-Regular',
        bold: 'Roboto-Bold',
        italic: 'Roboto-Italic',
        boldItalic: 'Roboto-BoldItalic',
        path: 'roboto/'
    },
    Inter: {
        regular: 'Inter-Regular',
        bold: 'Inter-Bold',
        italic: 'Inter-Italic',
        boldItalic: 'Inter-BoldItalic',
        path: 'inter/static/'
    },
    Merienda: {
        regular: 'Merienda-Regular',
        bold: 'Merienda-Bold',
        // Merienda does not have Italic or BoldItalic styles, so they are omitted.
        // The getFontInfo function will gracefully fall back to regular or bold.
        path: 'merienda/static/'
    }
};

/**
 * Determines the correct font file URL and filename based on family, bold, and italic settings.
 * Includes fallbacks for fonts that don't support certain styles.
 * @param family The desired font family (e.g., "Roboto").
 * @param isBold Whether to use the bold variant.
 * @param isItalic Whether to use the italic variant.
 * @returns An object with the font URL and filename.
 */
const getFontInfo = (family: string, isBold: boolean, isItalic: boolean): { url: string; filename: string } => {
    const fontConfig = FONT_STYLES[family];
    if (!fontConfig) {
        console.warn(`Font family "${family}" not found, falling back to Roboto.`);
        return getFontInfo('Roboto', isBold, isItalic);
    }

    let styleName;
    if (isBold && isItalic) {
        styleName = fontConfig.boldItalic || fontConfig.italic || fontConfig.bold || fontConfig.regular;
    } else if (isBold) {
        styleName = fontConfig.bold;
    } else if (isItalic) {
        styleName = fontConfig.italic || fontConfig.regular;
    } else {
        styleName = fontConfig.regular;
    }

    const filename = `${styleName}.ttf`;
    const url = `${GOOGLE_FONTS_BASE_URL}${fontConfig.path}${filename}`;
    
    return { url, filename };
};


// Use proxy to avoid CORS issues if possible, otherwise use a direct link with CORS enabled
const AUDIO_URL = 'https://corsproxy.io/?' + encodeURIComponent('https://raw.githubusercontent.com/ffmpegwasm/testdata/master/video-15s.avi.sound.mp3');


const loadFFmpeg = async (onProgress: RenderProgressCallback): Promise<any> => {
    if (ffmpeg) return ffmpeg;
    
    const FFmpegModule = (window as any).FFmpeg;
    if (!FFmpegModule) {
        throw new Error("FFmpeg library has not been loaded. Please check the script tag in index.html.");
    }
    const { FFmpeg } = FFmpegModule;

    onProgress("Initializing Renderer (FFmpeg.wasm)...");
    const newFFmpeg = new FFmpeg();

    newFFmpeg.on('log', ({ message }: { message: string }) => {
       // console.log('[FFMPEG]', message);
    });

    newFFmpeg.on('progress', ({ progress, time }: { progress: number, time: number }) => {
        onProgress(`Rendering... ${Math.round(progress * 100)}%`, progress);
    });
    
    onProgress("Loading FFmpeg Core...");
    await newFFmpeg.load({
        coreURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js'
    });
    
    ffmpeg = newFFmpeg;
    return ffmpeg;
};

// Escapes special characters for the ffmpeg drawtext filter
const escapeFFmpegText = (text: string) => {
    return text.replace(/[:'%\\,]/g, '\\$&');
};

export const renderVideoClientSide = async ({
    options,
    storyboard,
    onProgress,
    isPreview,
}: {
    options: VideoOptions;
    storyboard: StoryboardScene[];
    onProgress: RenderProgressCallback;
    isPreview?: boolean;
}): Promise<string> => {
    
    const FFmpegModule = (window as any).FFmpeg;
    if (!FFmpegModule) {
        throw new Error("FFmpeg library has not been loaded. Please check the script tag in index.html.");
    }
    const { fetchFile } = FFmpegModule;
    
    const ffmpegInstance = await loadFFmpeg(onProgress);

    const { fontChoice, fontBold, fontItalic } = options;
    const fontInfo = getFontInfo(fontChoice, fontBold, fontItalic);

    onProgress(`Fetching assets (Font: ${fontInfo.filename})...`);
    
    const [fontData, audioData] = await Promise.all([
        fetchFile(fontInfo.url),
        fetchFile(AUDIO_URL),
    ]);
    
    const fontPathInMemfs = `/usr/share/fonts/${fontInfo.filename}`;
    await ffmpegInstance.writeFile(fontPathInMemfs, fontData);
    await ffmpegInstance.writeFile('input.mp3', audioData);
    
    const bgFilename = 'background.png';
    if(options.generatedBgUrl) {
         await ffmpegInstance.writeFile(bgFilename, await fetchFile(options.generatedBgUrl));
    } else {
         const [w, h] = options.aspect.split(':').map(Number);
         const placeholderUrl = `https://placehold.co/${w*100}x${h*100}/1f2937/4b5563.png?text=${encodeURIComponent(options.bgFilename)}`;
         await ffmpegInstance.writeFile(bgFilename, await fetchFile(placeholderUrl));
    }


    const {
        captionBgStyle, captionBgColor, captionBgOpacity, captionBgPadding,
        fontSize, borderThickness, outlineColor,
        shadowOpacity, shadowDistance, shadowColor, activeColor,
        captionPos, captionMarginV
    } = options;

    const firstScene = storyboard[0] ?? { dialogue: "Your amazing video script appears here!" };
    const textToRender = escapeFFmpegText(firstScene.dialogue);

    let yPos = '';
    switch(captionPos) {
        case 'Top': yPos = `${captionMarginV}`; break;
        case 'Middle': yPos = `(h-text_h)/2`; break;
        case 'Bottom': yPos = `h-text_h-${captionMarginV}`; break;
    }

    const filterOptions = [
        `fontfile='${fontPathInMemfs}'`,
        `text='${textToRender}'`,
        `fontsize=${fontSize}`,
        `fontcolor=${activeColor}`,
        `x=(w-text_w)/2`,
        `y=${yPos}`,
        `borderw=${borderThickness}`,
        `bordercolor=${outlineColor}`,
    ];

    if (shadowOpacity > 0) {
        filterOptions.push(
            `shadowcolor=${shadowColor}`,
            `shadowx=${shadowDistance}`,
            `shadowy=${shadowDistance}`
        );
    }
    
    if (captionBgStyle === 'Full') {
        const rgba = `${captionBgColor}@${captionBgOpacity}`;
        filterOptions.push(
            `box=1`,
            `boxcolor=${rgba}`,
            `boxborderw=${captionBgPadding}`
        );
    }

    const drawtextFilter = `drawtext=${filterOptions.join(':')}`;

    const command = [
        '-loop', '1',          // Loop the input image
        '-i', bgFilename,     // Input image
        '-i', 'input.mp3',      // Input audio
        '-vf', drawtextFilter, // Apply the text filter
        '-c:v', 'libx264',      // Video codec
        '-c:a', 'aac',          // Audio codec
        '-pix_fmt', 'yuv420p',  // Pixel format for compatibility
        '-shortest',            // Finish encoding when the shortest input stream ends (the audio)
        'output.mp4'            // Output file name
    ];
    
    onProgress("Executing FFmpeg command...");
    console.log('Running FFmpeg with command:', command.join(' '));

    await ffmpegInstance.exec(...command);

    onProgress("Finalizing video...");
    const data = await ffmpegInstance.readFile('output.mp4');
    const blob = new Blob([data], { type: 'video/mp4' });
    return URL.createObjectURL(blob);
};