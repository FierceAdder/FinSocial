import { describe, it, expect, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Modal from '../components/Modal';
import Term from '../components/Term';

function Harness({ onClose = () => {} }) {
  const [open, setOpen] = useState(false);
  return (
    <StrictMode>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Modal title="Trade" onClose={() => { onClose(); setOpen(false); }}><p>Body</p></Modal>
      )}
    </StrictMode>
  );
}

const setup = async (onClose) => {
  const user = userEvent.setup();
  render(<Harness onClose={onClose} />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  return { user, dialog: screen.getByRole('dialog', { name: 'Trade' }) };
};

describe('Modal', () => {
  it('opens as a modal dialog, closes from its button and returns focus to the opener', async () => {
    const onClose = vi.fn();
    const { user, dialog } = await setup(onClose);
    expect(dialog).toHaveAttribute('open');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on the Escape request', async () => {
    const { dialog } = await setup();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on a backdrop click only when the press started on the backdrop', async () => {
    const { dialog } = await setup();
    fireEvent.pointerDown(screen.getByText('Body'));
    fireEvent.click(dialog); // drag that ended outside the card
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lets Escape close only an open Term, not the modal', () => {
    const onClose = vi.fn();
    render(<Modal title="Trade" onClose={onClose}><Term id="rsi">RSI</Term></Modal>);
    const term = screen.getByRole('button', { name: 'RSI' });
    fireEvent.click(term);
    // A prevented keydown is what stops the browser sending the dialog its cancel.
    expect(fireEvent.keyDown(term, { key: 'Escape' })).toBe(false);
    expect(term).toHaveAttribute('aria-expanded', 'false');
    expect(onClose).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(term, { key: 'Escape' })).toBe(true);
  });

  it('uses the latest onClose after a rerender', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Modal title="Trade" onClose={first}>Body</Modal>);
    rerender(<Modal title="Trade" onClose={second}>Body</Modal>);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('returns focus when the parent unmounts it while open', () => {
    const page = (open) => (
      <>
        <button type="button">Opener</button>
        {open && <Modal title="Trade" onClose={() => {}}>Body</Modal>}
      </>
    );
    const { rerender } = render(page(false));
    screen.getByRole('button', { name: 'Opener' }).focus();
    rerender(page(true));
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    rerender(page(false));
    expect(screen.getByRole('button', { name: 'Opener' })).toHaveFocus();
  });
});
