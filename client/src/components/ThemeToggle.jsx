import { Moon, Sun } from 'lucide-react';
import { toggleTheme, useTheme } from '../utils/theme';
import './visuals.css';

export default function ThemeToggle({ className = '' }) {
  const dark = useTheme() === 'dark';
  return (
    <button type="button" className={`theme-toggle ${className}`.trim()} aria-label="Dark mode" aria-pressed={dark} onClick={(e) => toggleTheme(e.currentTarget)}>
      {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </button>
  );
}
