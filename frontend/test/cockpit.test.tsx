import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import Cockpit from '../src/screens/Cockpit';
import {useAuthStore} from '../src/store/stores';

const bundle={lease:'private-lease',script:'YQ==',style:'Yg=='};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

test('opens the shared console without credentials or same-origin access in the frame',async()=>{
  useAuthStore.setState({token:'private-mobile'});
  const call=vi.fn(async()=>Response.json(bundle));
  vi.stubGlobal('fetch',call);
  render(<Cockpit/>);
  const frame=await screen.findByTitle('Cockpit');
  expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
  expect(frame.getAttribute('srcdoc')).not.toContain('private-');
  expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith('/api/apps/cockpit/console',expect.objectContaining({method:'POST',body:'{"kind":"open"}'}));
});

test('offline console waits for explicit reconnect and rejects malformed bundles',async()=>{
  const call=vi.fn().mockResolvedValueOnce(Response.json({error:'未连接'},{status:503}))
    .mockResolvedValueOnce(Response.json({...bundle,script:'</script>'})).mockResolvedValueOnce(Response.json(bundle));
  vi.stubGlobal('fetch',call);
  render(<Cockpit/>);
  expect((await screen.findByRole('alert')).textContent).toContain('未连接');
  expect(call).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('重新连接'));
  await screen.findByText(/服务器响应格式不匹配/);
  expect(screen.queryByTitle('Cockpit')).toBeNull();
  fireEvent.click(screen.getByText('重新连接'));
  await screen.findByTitle('Cockpit');
});
