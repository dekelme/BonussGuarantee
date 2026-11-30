declare module 'bidi-js' {
  interface EmbeddingLevels {
    levels: Uint8Array;
    paragraphs: { start: number; end: number; level: number }[];
  }

  export default function createBidi(): {
    getEmbeddingLevels(text: string, direction: 'ltr' | 'rtl'): EmbeddingLevels;
    getReorderedString(text: string, levels: EmbeddingLevels): string;
    getReorderedIndices(text: string, levels: EmbeddingLevels): number[];
  };
}
