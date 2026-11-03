declare const preset: {
  theme: {
    extend: {
      colors: Record<string, string | Record<string, string>> & { rank: Record<string, string> };
      fontFamily: { sans: string[]; mono: string[] };
      transitionDuration: { fast: string; base: string };
      boxShadow: { glow: string };
    };
  };
};
export default preset;
