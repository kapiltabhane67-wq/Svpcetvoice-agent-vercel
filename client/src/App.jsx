import { useEffect, useState } from 'react';
import Header from './components/site/Header.jsx';
import Hero from './components/site/Hero.jsx';
import Programs from './components/site/Programs.jsx';
import WhyRadiant from './components/site/WhyRadiant.jsx';
import Testimonials from './components/site/Testimonials.jsx';
import Footer from './components/site/Footer.jsx';
import VoiceAgentModal from './components/site/VoiceAgentModal.jsx';
import ConsoleLayout from './components/console/ConsoleLayout.jsx';
import ApplicationForm from './components/site/ApplicationForm.jsx';
import AuthPage from './components/auth/AuthPage.jsx';
import { discardDemoCredentials, logout } from './auth.js';
import ConsoleAccess from './components/auth/ConsoleAccess.jsx';

export default function App() {
  useEffect(discardDemoCredentials, []);
  const [voiceOpen, setVoiceOpen] = useState(false);
  if (window.location.pathname.startsWith('/login') || window.location.pathname.startsWith('/signup')) return <AuthPage />;
  if (window.location.pathname.startsWith('/apply')) return <><button onClick={logout} style={{ position: 'fixed', top: 20, right: 20, zIndex: 5, border: '1px solid #11233B', background: '#fff', color: '#11233B', padding: '9px 12px', fontWeight: 800, fontSize: 11 }}>Log out</button><ApplicationForm /></>;
  if (window.location.pathname.startsWith('/console')) return <ConsoleAccess>{user=><ConsoleLayout user={user} onTestCall={() => setVoiceOpen(true)}><VoiceAgentModal open={voiceOpen} onClose={() => setVoiceOpen(false)} /></ConsoleLayout>}</ConsoleAccess>;
  return <><main className="site"><Header onTalk={() => setVoiceOpen(true)} /><Hero onTalk={() => setVoiceOpen(true)} /><Programs /><WhyRadiant /><Testimonials /><Footer /></main><VoiceAgentModal open={voiceOpen} onClose={() => setVoiceOpen(false)} /></>;
}
