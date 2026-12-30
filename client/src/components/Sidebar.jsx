import { NavLink, useNavigate } from 'react-router-dom';
import useStore from '../store';
import { useLogout } from '../hooks/useLogout';
import { Home, Users, MessageSquare, Briefcase, TrendingUp, LogOut, Bell, Clock, UserCircle, EyeOff, Megaphone } from 'lucide-react';
import { APP_BASE } from '../constants/routes';
import MarketDate from './MarketDate';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import MentorBadge from './MentorBadge';


const Sidebar = ({ onNotifClick, mobileOpen }) => {
  const { user, unreadCount } = useStore();
  const handleLogout = useLogout();
  const navigate = useNavigate();


  const navItems = [
    { to: APP_BASE, icon: <Home size={18} />, label: 'Home' },
    { to: `${APP_BASE}/replay`, icon: <EyeOff size={18} />, label: 'Blind Replay' },
    { to: `${APP_BASE}/tribe`, icon: <Users size={18} />, label: 'Tribe Rooms' },
    { to: `${APP_BASE}/forum`, icon: <MessageSquare size={18} />, label: 'Q&A Forum' },
    { to: `${APP_BASE}/portfolio`, icon: <Briefcase size={18} />, label: 'Portfolio' },
    { to: `${APP_BASE}/stocks`, icon: <TrendingUp size={18} />, label: 'Stocks' },
    { to: `${APP_BASE}/signals`, icon: <Megaphone size={18} />, label: 'Signals' },
    { to: `${APP_BASE}/hindsight`, icon: <Clock size={18} />, label: 'Hindsight' },
    ...(user ? [{ to: `${APP_BASE}/profile/${user.id}`, icon: <UserCircle size={18} />, label: 'My Profile' }] : []),
  ];


  return (
    <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} id="sidebar">
      <div className="sidebar-top">
        <div className="logo">
          <Logo />
          <span>FinSocial</span>
        </div>
        <div className="sidebar-top-actions">
          <ThemeToggle />
          <button className="notif-bell" onClick={onNotifClick} aria-label="Notifications">
            <Bell size={18} />
            {unreadCount > 0 && <span className="notif-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
          </button>
        </div>
      </div>

      <MarketDate />

      <nav className="nav">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === APP_BASE}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          >
            {item.icon}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {user && (
        <div
          className="sidebar-profile"
          id="sidebarProfile"
          style={{ cursor: 'pointer' }}
          onClick={() => navigate(`${APP_BASE}/profile/${user.id}`)}
          title="View my profile"
        >
          <div className="profile-av">{user.firstName?.[0]}{user.lastName?.[0]}</div>
          <div className="profile-meta">
            <strong>
              {user.firstName} {user.lastName}
            </strong>
            <span>{user.isVerified ? <MentorBadge /> : user.experienceLevel === 'advanced' ? 'Advanced' : user.experienceLevel === 'intermediate' ? 'Intermediate' : 'Beginner'}</span>
          </div>
          <button
            className="logout-btn"
            onClick={(e) => { e.stopPropagation(); handleLogout(); }}
            title="Sign out"
          >
            <LogOut size={16} />
          </button>
        </div>
      )}

    </aside>
  );
};

export default Sidebar;
