import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../api/client', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
import apiClient from '../api/client';
import TradeModal from '../components/TradeModal';

const stock = { id: 's1', displayTicker: 'TCS', price: 100.5, lastUpdated: '2026-11-27T00:00:00.000Z' };
const portfolio = (balance = 1000, qty = 3) => ({ data: { balance, holdings: qty ? [{ stockId: 's1', qty }] : [] } });
const quantity = () => screen.getByLabelText('Number of shares');
const type = (value) => fireEvent.change(quantity(), { target: { value } });
const open = async (props) => {
  render(<TradeModal stock={stock} onClose={() => {}} {...props} />);
  await screen.findByLabelText('Number of shares');
};

beforeEach(() => {
  vi.resetAllMocks();
  apiClient.get.mockResolvedValue(portfolio());
});

describe('TradeModal', () => {
  it('shows cash, shares owned, the dated price, the total and what is left', async () => {
    await open({ initialQuantity: 4 });
    const text = screen.getByRole('dialog').textContent;
    for (const part of ['Cash₹1,000.00', 'You own3 shares', 'Price on 27 Nov 2026₹100.50', 'Total cost₹402.00', 'Cash left₹598.00']) {
      expect(text).toContain(part);
    }
    expect(screen.getByRole('button', { name: 'Buy 4 shares' })).not.toHaveAttribute('aria-disabled');
  });

  it('opens on the side and quantity it is given', async () => {
    await open({ initialSide: 'SELL', initialQuantity: 2 });
    expect(screen.getByRole('button', { name: 'Sell 2 shares' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('dialog').textContent).toContain('Shares left1 share');
  });

  it.each([
    ['', 'Enter how many shares you want.'],
    ['0', 'Use a whole number of shares, 1 or more.'],
    ['-2', 'Use a whole number of shares, 1 or more.'],
    ['1.5', 'Use a whole number of shares, 1 or more.'],
    ['10', 'You do not have enough cash. You can buy up to 9 shares.'],
  ])('blocks a buy of "%s"', async (value, sentence) => {
    await open();
    type(value);
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy shares' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.submit(quantity().closest('form'));
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it.each([
    [3, 'You only own 3 shares of TCS.'],
    [0, 'You do not own any TCS shares, so there is nothing to sell.'],
  ])('blocks selling more than the %i owned', async (owned, sentence) => {
    apiClient.get.mockResolvedValue(portfolio(1000, owned));
    await open({ initialSide: 'SELL', initialQuantity: 4 });
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sell shares' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('allows spending exactly all the cash', async () => {
    apiClient.get.mockResolvedValue(portfolio(201));
    await open({ initialQuantity: 2 });
    expect(screen.getByRole('button', { name: 'Buy 2 shares' })).not.toHaveAttribute('aria-disabled');
  });

  it('places one order on a double click and shows the price the server returned', async () => {
    let answer;
    apiClient.post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const onTraded = vi.fn();
    const user = userEvent.setup();
    await open({ onTraded });
    await user.dblClick(screen.getByRole('button', { name: 'Buy 1 share' }));
    fireEvent.submit(quantity().closest('form'));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post).toHaveBeenCalledWith('/trades/execute', { stockId: 's1', side: 'BUY', quantity: 1, reason: undefined });
    const data = { trade: { side: 'BUY', quantity: 1, executionPrice: 101.25, totalValue: 101.25 }, newBalance: 898.75 };
    answer({ data });
    expect(await screen.findByText(/^Bought 1 share of TCS at ₹101\.25 each/)).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
    expect(onTraded).toHaveBeenCalledWith(data);
  });

  it('shows a server error, keeps what was typed and lets them try again', async () => {
    apiClient.post.mockRejectedValue({ response: { data: { error: 'TCS has no recent price, so it cannot be bought.' } } });
    const user = userEvent.setup();
    await open();
    type('2');
    await user.type(screen.getByLabelText('Why? (optional)'), 'good results');
    await user.click(screen.getByRole('button', { name: 'Buy 2 shares' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('TCS has no recent price, so it cannot be bought.');
    expect(quantity()).toHaveValue(2);
    expect(screen.getByLabelText('Why? (optional)')).toHaveValue('good results');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy 2 shares' })).not.toHaveAttribute('aria-disabled'));
    await user.click(screen.getByRole('button', { name: 'Buy 2 shares' }));
    expect(apiClient.post).toHaveBeenCalledTimes(2);
  });

  it('counts up to the last share that fits, despite float division', async () => {
    apiClient.get.mockResolvedValue(portfolio(300.27, 0));
    render(<TradeModal stock={{ ...stock, price: 100.09 }} initialQuantity={4} onClose={() => {}} />);
    expect(await screen.findByText('You do not have enough cash. You can buy up to 3 shares.')).toBeInTheDocument();
  });

  it.each([
    ['a refusal', { response: { data: { error: 'Insufficient balance' } } }, 'Insufficient balance'],
    ['a lost reply', new Error('timeout'), 'your order may have gone through. The figures here are fresh'],
  ])('after %s, reads the figures again and waits for them before another order', async (_, failure, sentence) => {
    let fresh;
    apiClient.get.mockResolvedValueOnce(portfolio()).mockReturnValueOnce(new Promise((resolve) => { fresh = resolve; }));
    apiClient.post.mockRejectedValue(failure);
    const user = userEvent.setup();
    await open({ initialQuantity: 2 });
    const button = screen.getByRole('button', { name: 'Buy 2 shares' });
    await user.click(button);
    expect(apiClient.get).toHaveBeenCalledTimes(2);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.click(button);
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    fresh(portfolio(799, 5));
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    expect(screen.getByRole('alert')).toHaveTextContent(sentence);
    expect(screen.getByRole('dialog').textContent).toContain('You own5 shares');
    expect(quantity()).toHaveValue(2);
    expect(button).toHaveFocus();
  });

  it('stays open while an order is out, and closes on Escape once answered', async () => {
    let fail;
    apiClient.post.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const onClose = vi.fn();
    const user = userEvent.setup();
    await open({ onClose });
    const escape = () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    await user.click(screen.getByRole('button', { name: 'Buy 1 share' }));
    expect(screen.getByRole('button', { name: 'Placing order…' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    escape();
    expect(fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    fail({ response: { data: { error: 'No' } } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No');
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says loading, then offers a retry when cash and shares do not load', async () => {
    apiClient.get.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    render(<TradeModal stock={stock} onClose={() => {}} />);
    expect(screen.getByText('Loading your cash and shares…')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Number of shares')).toBeInTheDocument();
  });
});
