import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Term from '../components/Term';
import GLOSSARY from '../constants/glossary';

const button = (name) => screen.getByRole('button', { name });
const two = () => render(
  <p><Term id="rsi">RSI</Term> and <Term id="macd">MACD</Term> <a href="#x">elsewhere</a></p>,
);
const hover = (el, type) => fireEvent[type](el, { pointerType: 'mouse' });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Term', () => {
  it('opens and closes on click and by keyboard', async () => {
    const user = userEvent.setup();
    two();
    await user.click(button('RSI'));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(GLOSSARY.rsi)).toBeInTheDocument();
    await user.click(button('RSI'));
    expect(screen.queryByText(GLOSSARY.rsi)).toBeNull();
    await user.keyboard('{Enter}');
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes on Escape, on an outside tap and when focus leaves', async () => {
    const user = userEvent.setup();
    two();
    await user.click(button('RSI'));
    await user.keyboard('{Escape}');
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
    await user.click(button('RSI'));
    fireEvent.pointerDown(document.body);
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
    await user.click(button('RSI'));
    act(() => screen.getByText(GLOSSARY.rsi).focus()); // tapping the definition
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps only one definition open', () => {
    two();
    fireEvent.click(button('RSI'));
    fireEvent.click(button('MACD'));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
    expect(button('MACD')).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens on hover after a delay and stays while the pointer is over the definition', () => {
    vi.useFakeTimers();
    two();
    const wrap = button('RSI').parentElement;
    hover(wrap, 'pointerEnter');
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
    act(() => vi.advanceTimersByTime(300));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
    hover(wrap, 'pointerLeave');
    hover(wrap, 'pointerEnter'); // crossed into the definition
    act(() => vi.advanceTimersByTime(300));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
    hover(wrap, 'pointerLeave');
    act(() => vi.advanceTimersByTime(300));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'false');
  });

  it('stays open after a click when the pointer leaves', () => {
    vi.useFakeTimers();
    two();
    const wrap = button('RSI').parentElement;
    hover(wrap, 'pointerEnter');
    act(() => vi.advanceTimersByTime(300));
    fireEvent.click(button('RSI'));
    hover(wrap, 'pointerLeave');
    act(() => vi.advanceTimersByTime(300));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
  });

  it('stays open after a tap, where the touch also fires pointerEnter', () => {
    vi.useFakeTimers();
    two();
    fireEvent.pointerEnter(button('RSI').parentElement, { pointerType: 'touch' });
    fireEvent.click(button('RSI'));
    act(() => vi.advanceTimersByTime(300));
    expect(button('RSI')).toHaveAttribute('aria-expanded', 'true');
  });

  it('does not pass its click to a clickable parent', () => {
    const row = vi.fn();
    render(<div onClick={row}><Term id="rsi">RSI</Term></div>);
    fireEvent.click(button('RSI'));
    expect(row).not.toHaveBeenCalled();
  });

  it('renders an unknown id as plain text and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<p><Term id="nope">Mystery</Term></p>);
    expect(screen.getByText('Mystery')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nope'));
  });
});

describe('glossary', () => {
  it('keeps every definition to 30 words', () => {
    const long = Object.entries(GLOSSARY).filter(([, text]) => text.trim().split(/\s+/).length > 30);
    expect(long).toEqual([]);
  });

  it('defines every id used in the app', () => {
    // Keys for files in this folder start './', so the tests are left out.
    const files = import.meta.glob('../**/*.jsx', { query: '?raw', import: 'default', eager: true });
    const used = Object.entries(files)
      .filter(([path]) => !path.startsWith('./'))
      .flatMap(([, code]) => [...code.matchAll(/<Term\s+id="([^"]+)"/g)])
      .map((match) => match[1]);
    expect(Object.keys(files)).toContain('../components/Term.jsx');
    expect(used.filter((id) => !Object.hasOwn(GLOSSARY, id))).toEqual([]);
  });
});
