import { useEffect, useState } from 'react';
import { api } from '../../lib.js';
import { discardDemoCredentials } from '../../auth.js';

export default function ConsoleAccess({children}) {
  const [state,setState]=useState({loading:true,user:null,error:''});
  useEffect(()=>{
    discardDemoCredentials();let active=true;
    api('/api/auth/me').then(({user})=>{
      if(!active)return;
      if(!['staff','admin'].includes(user.role)){window.location.replace('/apply');return;}
      setState({loading:false,user,error:''});
    }).catch(()=>{if(active)window.location.replace('/login');});
    return()=>{active=false;};
  },[]);
  return state.loading?<p role="status">Checking your session…</p>:children(state.user);
}
