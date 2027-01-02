import {cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {afterEach,expect,test,vi} from 'vitest';
import {ProviderAccounts} from '../src/screens/ProviderAccounts';
import {authFlow} from '../src/domain/providerAuth';

const {providerAuth,send}=vi.hoisted(()=>({providerAuth:vi.fn(),send:vi.fn()}));
vi.mock('../src/store/runtime',()=>({send,api:{providerAuth,providerAccounts:async()=>({providers:[
  {id:'openai-codex',name:'Codex',auth:'oauth',active:true},
  {id:'anthropic',name:'Claude',auth:'api_key',active:false},
]})}}));
afterEach(()=>{cleanup();sessionStorage.clear();vi.resetAllMocks();});

test('manual callback stays out of browser storage and chat; refreshes model catalog',async()=>{
  providerAuth.mockResolvedValueOnce({id:'flow',state:'waiting',prompt:{step:'step',type:'manual_code',message:'paste callback'}}).mockResolvedValueOnce({state:'success'});
  const view=render(<ProviderAccounts/>);
  fireEvent.click(view.getByText('模型账号'));
  fireEvent.click(await view.findByText('重新登录'));
  const input=await view.findByLabelText(/若未自动完成/);
  expect(input.getAttribute('type')).toBe('password');
  fireEvent.change(input,{target:{value:'private-callback'}});
  expect(sessionStorage.getItem('aldera:provider-flow')).toBe('flow');
  fireEvent.click(view.getByText('继续'));
  await view.findByText('授权已保存');
  expect(providerAuth).toHaveBeenLastCalledWith({action:'answer',id:'flow',step:'step',value:'private-callback'});
  expect(send.mock.calls).toEqual([[{type:'model-catalog'}]]);
  expect(sessionStorage.getItem('aldera:provider-flow')).toBeNull();
});

test('logout requires confirmation and never offers to overwrite an API key',async()=>{
  providerAuth.mockResolvedValueOnce({state:'success'});
  const view=render(<ProviderAccounts/>);
  fireEvent.click(view.getByText('模型账号'));
  fireEvent.click(await view.findByText('退出'));
  expect(view.getByText('Claude').closest('.provider-row')?.querySelector('button')).toBeNull();
  expect(providerAuth).not.toHaveBeenCalled();
  fireEvent.click(view.getByText('确认退出'));
  await waitFor(()=>expect(providerAuth).toHaveBeenCalledWith({action:'logout',provider:'openai-codex'}));
});

test('rejects non-HTTPS login links',()=>{
  expect(authFlow.safeParse({state:'waiting',notice:{type:'auth_url',url:'javascript:alert(1)'}}).success).toBe(false);
});
