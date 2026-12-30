import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
    expect(screen.getByRole('button', { name: 'Buy 4 shares' })).toBeEnabled();
  });

  it('opens on the side and quantity it is given', async () => {
    await open({ initialSide: 'SELL', initialQuantity: 2 });
    expect(screen.getByRole('button', { name: 'Sell 2 shares' })).toBeEnabled();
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
    expect(screen.getByRole('button', { name: 'Buy shares' })).toBeDisabled();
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
    expect(screen.getByRole('button', { name: 'Sell shares' })).toBeDisabled();
  });

  it('allows spending exactly all the cash', async () => {
    apiClient.get.mockResolvedValue(portfolio(201));
    await open({ initialQuantity: 2 });
    expect(screen.getByRole('button', { name: 'Buy 2 shares' })).toBeEnabled();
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
    expect(await screen.findByText('₹101.25', { selector: 'strong' })).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: 'Buy 2 shares' }));
    expect(apiClient.post).toHaveBeenCalledTimes(2);
  });

  it('says loading, then offers a retry when cash and shares do not load', async () => {
    apiClient.get.mockRejectedValueOnce(new Error('down'));
    const user = userEvent.setup();
    render(<TradeModal stock={stock} onClose={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your cash and shares');
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Number of shares')).toBeInTheDocument();
  });
});
