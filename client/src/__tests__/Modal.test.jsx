import { describe, it, expect, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Modal from '../components/Modal';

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
});
