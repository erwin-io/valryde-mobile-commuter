import config from '../../../capacitor.config';

describe('native bridge logging privacy', () => {
  it('disables Capacitor RPC payload logging in debug and release, including platform overrides', () => {
    expect(config.loggingBehavior).toBe('none');
    expect(config.android?.loggingBehavior ?? config.loggingBehavior).toBe('none');
    expect(config.ios?.loggingBehavior ?? config.loggingBehavior).toBe('none');
  });
});
