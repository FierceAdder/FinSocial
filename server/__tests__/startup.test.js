process.env.JWT_SECRET = 'test_secret_for_ci_only_not_production';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/testdb';

const mockListen = jest.fn();
const mockReprice = jest.fn();
const mockSync = jest.fn();
const mockSetupJobs = jest.fn();
jest.mock('http', () => ({ ...jest.requireActual('http'), createServer: () => ({ listen: mockListen }) }));
jest.mock('../src/app', () => ({}));
jest.mock('../src/socket', () => () => ({}));
jest.mock('../src/services/marketSync', () => ({ repriceFromStored: mockReprice }));
jest.mock('../src/jobs/index', () => ({ setupJobs: mockSetupJobs }));
jest.mock('../src/jobs/workers', () => ({ startWorkers: jest.fn(), syncAndQueueSignals: mockSync }));
jest.mock('../src/utils/ensureTribeChannels', () => ({ ensureTribeChannelsIfNeeded: jest.fn() }));
const mockError = jest.fn();
jest.mock('../src/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: mockError }));

const boot = async () => {
  jest.isolateModules(() => require('../server'));
  await new Promise(setImmediate);
};
const never = () => new Promise(() => {});

beforeEach(() => {
  jest.clearAllMocks();
  mockReprice.mockResolvedValue([]);
  mockSetupJobs.mockReturnValue(never()); // Redis down: its calls never answer
  mockSync.mockReturnValue(never());
});

it('reprices stored data before listening, then syncs without waiting for it or for Redis', async () => {
  let finish;
  mockReprice.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  await boot();
  expect(mockListen).not.toHaveBeenCalled();
  expect(mockSync).not.toHaveBeenCalled();
  finish();
  await new Promise(setImmediate);
  expect(mockListen).toHaveBeenCalled();
  expect(mockSync).toHaveBeenCalledTimes(1);
});

it('does not serve prices when the repricing fails', async () => {
  const exit = jest.spyOn(process, 'exit').mockImplementation(() => {});
  mockReprice.mockRejectedValue(new Error('db down'));
  await boot();
  expect(exit).toHaveBeenCalledWith(1);
  expect(mockListen).not.toHaveBeenCalled();
  expect(mockError).toHaveBeenCalledWith(expect.stringContaining('Server not started'), { error: 'db down' });
  exit.mockRestore();
});
