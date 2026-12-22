/** Reads the Playground's saved theme without loading the Playground. */
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const hasSavedTheme = () => read('theme') !== null || read('darkMode') !== null;

export const savedThemeIsDark = () => {
  const theme = read('theme');
  return theme ? theme === 'dark' || theme === 'aurora' : read('darkMode') === 'true';
};
