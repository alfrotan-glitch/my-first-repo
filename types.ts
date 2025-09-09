


export type CaptionStylePreset = 'Modern' | 'Classic' | 'Minimalist';

export interface Sticker {
  id: string;
  emoji: string;
  tags: string[];
}

export interface AISuggestion {
  time_marker: string;
  suggestion_text: string;
  action?: {
    type: 'add_sticker';
    stickerId: string;
  };
}

export interface ColorPalette {
    activeColor: string;
    keywordColor: string;
    outlineColor: string;
}

export interface AIVideoStyle {
  aspect: '9:16' | '1:1' | '16:9';
  captionStylePreset: CaptionStylePreset;
  fontSize: number;
  activeColor: string;
  keywordColor: string;
  fontBold: boolean;
  outlineColor: string;
  shadowOpacity: number;
  captionBgStyle: 'None' | 'Full';
  captionBgOpacity: number;
  bgmName: string;
  useKenburns: boolean;
  bgFilename: string;
}

export type VocabLevel = 'Beginner' | 'Intermediate' | 'Advanced';

export interface VocabWord {
  word: string;
  level: VocabLevel;
}

export interface AIChapter {
  title: string;
  description: string;
}

export interface AIMetadata {
  title: string;
  description: string;
  tags: string[];
}

// New types for Supplemental Visuals (replaces Semantic Figures and B-Roll)
export type SemanticFigureStyle = 'Photorealistic' | 'Animated' | 'Abstract' | 'Cinematic';
export type SemanticFigureDensity = 'Low' | 'Medium' | 'High';
export type SemanticFigureInterpretation = 'Literal' | 'Metaphorical';

export interface AIFiguresConfig {
  style: SemanticFigureStyle;
  density: SemanticFigureDensity;
  interpretation: SemanticFigureInterpretation;
  creativeBrief: string;
}

export interface ManualFiguresConfig {
    selectedVideos: string[];
    firstAt: number;
    every: number;
    length: number;
}


export interface StoryboardScene {
  scene: number;
  visuals: string;
  dialogue: string;
}

export interface VideoGenerationResult {
  script: string;
  storyboard: StoryboardScene[];
}

export type RenderProgressCallback = (message: string, progress?: number) => void;


export interface VideoOptions {
  audioFilename: string;
  bgFilename: string;
  generatedBgUrl: string | null; // For AI-generated backgrounds
  aspect: '9:16' | '1:1' | '16:9';
  whisperSize: 'large-v3' | 'medium' | 'small';
  fontChoice: string;
  captionStylePreset: CaptionStylePreset;
  fontSize: number;
  activeColor: string;
  keywordColor: string;
  borderThickness: number;
  maxWordsPerLine: number;
  maxWordsPerCap: number;
  captionPos: 'Top' | 'Middle' | 'Bottom';
  captionMarginV: number;
  fontBold: boolean;
  fontItalic: boolean;
  outlineColor: string;
  shadowColor: string;
  shadowOpacity: number;
  shadowDistance: number;
  captionBgStyle: 'None' | 'Full';
  captionBgColor: string;
  captionBgOpacity: number;
  captionBgPadding: number;
  useStickers: boolean;
  selectedStickers: string[]; // Array of sticker IDs
  stickerDurationS: number;
  introMp4Name: string;
  introUseKey: boolean;
  outroMp4Name: string;
  outroUseKey: boolean;

  ctaLoopMp4Name: string;
  ctaStartS: number;
  ctaRepeatS: number;
  ctaKeyColor: string;
  ctaSimilarity: number;
  ctaBlend: number;
  ctaPos: 'Top' | 'Middle' | 'Bottom';
  bgmName: string;
  bgmDb: number;
  bgmDuck: boolean;
  useKenburns: boolean;
  useTts: boolean;
  ttsText: string;
  shortsMode: 'Off' | 'Auto' | 'Force';
  shortsMinS: number;
  shortsMaxS: number;
  dryRun: boolean;

  // Unified Supplemental Visuals
  figuresMode: 'Off' | 'AI' | 'Manual';
  aiFiguresConfig: AIFiguresConfig;
  manualFiguresConfig: ManualFiguresConfig;

  // Vocabulary Highlighting
  vocabHighlights: Record<VocabLevel, {
    enabled: boolean;
    color: string;
  }>;
}

export interface QAReport {
  sync_ms: number;
  lufs: number;
  contrast_min: number;
  figures_count: number;
  repro_hash: string;
}

// --- New Types for Drive/Worker Integration ---

export type JobStatus = 'Pending' | 'Rendering' | 'Ready' | 'Error';
export type AppMode = 'Quick' | 'Pro';

export interface DriveFile {
  id: string;
  name: string;
  // FIX: Add missing 'mimeType' property to align with backend data and fix type error.
  mimeType: string;
  webViewLink?: string;
  webContentLink?: string;
  createdTime: string;
}

export interface DriveAssetFiles {
  audio: DriveFile[];
  images: DriveFile[]; // For backgrounds
  videos: DriveFile[]; // For intros, outros, b-roll
  fonts: DriveFile[];
  music: DriveFile[];
  figures: DriveFile[];
}

export interface VideoJob {
  id: string; // e.g., job_20240520_123000_abcdef
  status: JobStatus;
  options: VideoOptions;
  jobFile?: DriveFile;
  outputFile?: DriveFile;
  qaFile?: DriveFile;
  logFile?: DriveFile;
  createdAt: string;
}