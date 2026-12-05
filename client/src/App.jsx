import React from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useLocation, Navigate } from 'react-router-dom';
import {
    LayoutDashboard,
    Package,
    ArrowLeftRight,
    ShieldCheck,
    Settings,
    Bell,
    MapPin,
    Users,
    LogOut,
    Menu,
    X,
    User,
    Lock,
    Info,
    Shield,
    Layers,
    Wrench,
    ChevronDown,
    ChevronRight,
    ShoppingCart,
    Clock, MapPinned } from 'lucide-react';
import axios from 'axios';

import { AuthProvider, useAuth } from './context/AuthContext';
import { useLanguage } from './context/LanguageContext';
import Dashboard from './pages/Dashboard';
import Equipment from './pages/Equipment';
import Transactions from './pages/Transactions';
import Calibrations from './pages/Calibrations';
import AssignLocation from './pages/AssignLocation';
import Repairs from './pages/Repairs';
import LocationManager from './pages/LocationManager';
import UserManagement from './pages/UserManagement';
import CategoryManager from './pages/CategoryManager';
import SpareParts from './pages/SpareParts';
import Login from './pages/Login';
import Register from './pages/Register';
import './index.css';

const SidebarItem = ({ to, icon: Icon, labelKey, isSubItem = false }) => {
    const location = useLocation();
    const { t } = useLanguage();
    const isActive = location.pathname === to;

    return (
        <Link to={to} className={`nav-item ${isActive ? 'active' : ''} ${isSubItem ? 'sub-item' : ''}`}>
            <div className="nav-item-content">
                <Icon size={isSubItem ? 16 : 20} className="nav-item-icon" />
                <span className="nav-item-label">{t(labelKey)}</span>
            </div>
        </Link>
    );
};

const SidebarGroup = ({ labelKey, icon: Icon, children, defaultOpen = false }) => {
    const [isOpen, setIsOpen] = React.useState(defaultOpen);
    const { t } = useLanguage();
    const location = useLocation();

    // Tự động mở Group nếu có submenu đang active
    React.useEffect(() => {
        const hasActiveChild = React.Children.toArray(children).some(
            child => child.props.to === location.pathname
        );
        if (hasActiveChild) setIsOpen(true);
    }, [location.pathname, children]);

    return (
        <div className={`nav-group ${isOpen ? 'open' : ''}`}>
            <div className="nav-group-header" onClick={() => setIsOpen(!isOpen)}>
                <div className="nav-item-content">
                    <Icon size={20} className="nav-item-icon" />
                    <span className="nav-item-label">{t(labelKey)}</span>
                </div>
                {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </div>
            {isOpen && <div className="nav-group-children">{children}</div>}
        </div>
    );
};

const PrivateRoute = ({ children, adminOnly = false }) => {
    const { user, loading } = useAuth();
    const { t } = useLanguage();
    if (loading) return <div>{t('loading')}</div>;
    if (!user) return <Navigate to="/login" />;
    if (adminOnly && user.role !== 'admin') return <Navigate to="/" />;
    return children;
};

const AccountInfoModal = ({ isOpen, onClose, user }) => {
    const { t } = useLanguage();
    if (!isOpen) return null;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content glass-card" onClick={e => e.stopPropagation()} style={{ maxWidth: '400px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                    <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: '800' }}>{t('account_info')}</h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                        <X size={24} />
                    </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem', background: '#f8fafc', borderRadius: '12px' }}>
                        <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'linear-gradient(135deg, #6366f1, #a855f7)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 'bold' }}>
                            {user?.username?.substring(0, 2).toUpperCase()}
                        </div>
                        <div>
                            <div style={{ fontWeight: '700', fontSize: '1.1rem' }}>{user?.full_name}</div>
                            <div style={{ color: '#64748b', fontSize: '0.85rem' }}>@{user?.username}</div>
                        </div>
                    </div>
                    <div className="info-grid" style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.75rem' }}>
                        <div style={{ padding: '0.5rem', borderBottom: '1px solid #f1f5f9' }}>
                            <span style={{ fontSize: '0.75rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 'bold' }}>{t('role')}</span>
                            <div style={{ fontWeight: '600', textTransform: 'capitalize' }}>{user?.role}</div>
                        </div>
                        <div style={{ padding: '0.5rem', borderBottom: '1px solid #f1f5f9' }}>
                            <span style={{ fontSize: '0.75rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 'bold' }}>{t('department')}</span>
                            <div style={{ fontWeight: '600' }}>{user?.department || 'N/A'}</div>
                        </div>
                        <div style={{ padding: '0.5rem', borderBottom: '1px solid #f1f5f9' }}>
                            <span style={{ fontSize: '0.75rem', color: '#94a3b8', textTransform: 'uppercase', fontWeight: 'bold' }}>{t('employee_id')}</span>
                            <div style={{ fontWeight: '600' }}>{user?.employee_id || 'N/A'}</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const ChangePasswordModal = ({ isOpen, onClose }) => {
    const { t } = useLanguage();
    const [currentPassword, setCurrentPassword] = React.useState('');
    const [newPassword, setNewPassword] = React.useState('');
    const [confirmPassword, setConfirmPassword] = React.useState('');
    const [loading, setLoading] = React.useState(false);
    const [message, setMessage] = React.useState({ type: '', text: '' });

    if (!isOpen) return null;

    const handleUpdate = async (e) => {
        e.preventDefault();
        if (newPassword !== confirmPassword) {
            return setMessage({ type: 'error', text: t('passwords_dont_match') });
        }
        setLoading(true);
        try {
            await axios.post('/api/auth/change-password', { currentPassword, newPassword });
            setMessage({ type: 'success', text: t('change_pass_success') });
            setTimeout(() => {
                onClose();
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
                setMessage({ type: '', text: '' });
            }, 2000);
        } catch (err) {
            setMessage({ type: 'error', text: err.response?.data?.error || t('change_pass_error') });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content glass-card" onClick={e => e.stopPropagation()} style={{ maxWidth: '400px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                    <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: '800' }}>{t('change_password')}</h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>
                        <X size={24} />
                    </button>
                </div>

                {message.text && (
                    <div style={{
                        padding: '0.75rem',
                        borderRadius: '8px',
                        marginBottom: '1rem',
                        backgroundColor: message.type === 'success' ? '#dcfce7' : '#fee2e2',
                        color: message.type === 'success' ? '#166534' : '#991b1b',
                        fontSize: '0.85rem',
                        fontWeight: '600'
                    }}>
                        {message.text}
                    </div>
                )}

                <form onSubmit={handleUpdate} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '700' }}>{t('current_password')}</label>
                        <input
                            type="password" required
                            className="input-field"
                            value={currentPassword}
                            onChange={e => setCurrentPassword(e.target.value)}
                            style={{ width: '100%', padding: '0.75rem' }}
                        />
                    </div>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '700' }}>{t('new_password')}</label>
                        <input
                            type="password" required
                            className="input-field"
                            value={newPassword}
                            onChange={e => setNewPassword(e.target.value)}
                            style={{ width: '100%', padding: '0.75rem' }}
                        />
                    </div>
                    <div>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '700' }}>{t('confirm_password')}</label>
                        <input
                            type="password" required
                            className="input-field"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            style={{ width: '100%', padding: '0.75rem' }}
                        />
                    </div>
                    <button type="submit" disabled={loading} className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '0.8rem' }}>
                        {loading ? t('processing') : t('save')}
                    </button>
                </form>
            </div>
        </div>
    );
};

const MainLayout = ({ children }) => {
    const { user, logout } = useAuth();
    const { lang, setLang, t } = useLanguage();
    const [isSidebarOpen, setIsSidebarOpen] = React.useState(false);
    const [isAccountModalOpen, setIsAccountModalOpen] = React.useState(false);
    const [isPasswordModalOpen, setIsPasswordModalOpen] = React.useState(false);
    const location = useLocation();

    const [userMenu, setUserMenu] = React.useState({ x: 0, y: 0, visible: false });

    // --- IDLE TIMER LOGIC ---
    // Tự động đăng xuất sau 30 phút không hoạt động
    const timeoutRef = React.useRef(null);
    const IDLE_TIME = 30 * 60 * 1000; // 30 mins

    const resetTimer = React.useCallback(() => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
            console.log('[IDLE] User inactive for 30 mins. Logging out...');
            logout();
        }, IDLE_TIME);
    }, [logout]);

    React.useEffect(() => {
        const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
        const handleActivity = () => resetTimer();

        events.forEach(event => window.addEventListener(event, handleActivity));
        resetTimer();

        return () => {
            events.forEach(event => window.removeEventListener(event, handleActivity));
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
        };
    }, [resetTimer]);

    // --- USER MENU LOGIC ---
    const toggleUserMenu = (e) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        setUserMenu({
            x: rect.right - 180,
            y: rect.bottom + 10,
            visible: !userMenu.visible
        });
    };

    React.useEffect(() => {
        const handleClick = () => setUserMenu(prev => ({ ...prev, visible: false }));
        window.addEventListener('click', handleClick);
        return () => window.removeEventListener('click', handleClick);
    }, []);

    return (
        <div className="app-container">
            {isSidebarOpen && <div className="sidebar-overlay" onClick={() => setIsSidebarOpen(false)}></div>}

            <aside className={`sidebar ${isSidebarOpen ? 'mobile-open' : ''}`}>
                <div className="sidebar-logo" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%', padding: '1.5rem 0', borderBottom: '1px solid #e2e8f0', marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                        <img src="/favicon.png" alt="PM System Icon" style={{ width: '72px', height: '72px', objectFit: 'contain' }} />
                        <span style={{ fontWeight: '900', fontSize: '1.5rem', color: '#6366f1', letterSpacing: '-0.025em' }}>PM System</span>
                    </div>
                    <button
                        className="mobile-toggle"
                        onClick={() => setIsSidebarOpen(false)}
                        style={{ display: 'none', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
                    >
                        <X size={24} />
                    </button>
                </div>

                <nav className="sidebar-nav">
                    <SidebarItem to="/" icon={LayoutDashboard} labelKey="dashboard" />

                    <SidebarGroup labelKey="equipment" icon={Package}>
                        <SidebarItem to="/equipment" icon={Layers} labelKey="manage_equipment" isSubItem />
                        <SidebarItem to="/transactions" icon={ArrowLeftRight} labelKey="transactions" isSubItem />
                        <SidebarItem to="/calibrations" icon={ShieldCheck} labelKey="calibrations" isSubItem />
                        <SidebarItem to="/assign-location" icon={MapPinned} labelKey="assign_location" isSubItem />
                        <SidebarItem to="/repairs" icon={Wrench} labelKey="repairs" isSubItem />
                    </SidebarGroup>

                    <SidebarGroup labelKey="spare_parts" icon={Wrench}>
                        <SidebarItem to="/spare-parts" icon={Package} labelKey="manage_spare_parts" isSubItem />
                        <SidebarItem to="/orders/history" icon={Clock} labelKey="order_history" isSubItem />
                        <SidebarItem to="/orders/progress" icon={ShoppingCart} labelKey="order_progress" isSubItem />
                    </SidebarGroup>

                    <SidebarGroup labelKey="admin_group" icon={Shield} defaultOpen={user?.role === 'admin'}>
                        <SidebarItem to="/locations" icon={MapPin} labelKey="locations" isSubItem />
                        <SidebarItem to="/categories" icon={Layers} labelKey="categories" isSubItem />
                        <SidebarItem to="/users" icon={Users} labelKey="users" isSubItem />
                        <SidebarItem to="/settings" icon={Settings} labelKey="settings" isSubItem />
                    </SidebarGroup>

                    <div className="sidebar-footer">
                        <button onClick={logout} className="nav-item nav-logout">
                            <div className="nav-item-content">
                                <LogOut size={20} className="nav-item-icon" />
                                <span className="nav-item-label">{t('logout')}</span>
                            </div>
                        </button>
                    </div>
                </nav>
            </aside>

            {/* Main Area */}
            <main className="main-content">
                <header className="top-bar">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <button
                            className="mobile-toggle"
                            onClick={() => setIsSidebarOpen(true)}
                            style={{ display: 'none', background: 'none', border: 'none', color: '#1e293b', cursor: 'pointer' }}
                        >
                            <Menu size={28} />
                        </button>
                        <h2 style={{ margin: 0 }}>{t('factory_management')}</h2>
                    </div>
                    <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center' }}>
                        {/* Language Selector */}
                        <div style={{ display: 'flex', alignItems: 'center', background: '#f1f5f9', padding: '0.25rem 0.5rem', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 'bold', marginRight: '0.4rem', color: '#64748b' }}>LANG:</span>
                            <select
                                value={lang}
                                onChange={(e) => setLang(e.target.value)}
                                style={{ border: 'none', background: 'transparent', outline: 'none', fontWeight: 'bold', cursor: 'pointer', color: '#6366f1', fontSize: '0.85rem' }}
                            >
                                <option value="vi">🇻🇳 VI</option>
                                <option value="en">🇺🇸 EN</option>
                                <option value="ko">🇰🇷 KO</option>
                            </select>
                        </div>

                        <Bell size={20} style={{ color: '#94a3b8', cursor: 'pointer' }} />
                        <div
                            onClick={toggleUserMenu}
                            style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', paddingLeft: '1rem', borderLeft: '1px solid #e2e8f0', cursor: 'pointer', position: 'relative' }}
                        >
                            <div style={{ width: '36px', height: '36px', borderRadius: '50%', background: 'linear-gradient(135deg, #6366f1, #a855f7)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 'bold' }}>
                                {user?.username?.substring(0, 2).toUpperCase()}
                            </div>
                            <div style={{ fontSize: '0.85rem' }}>
                                <div style={{ fontWeight: '600' }}>{user?.full_name}</div>
                                <div style={{ color: '#64748b', fontSize: '0.75rem', textTransform: 'capitalize' }}>{user?.role}</div>
                            </div>

                            {/* Custom User Menu */}
                            {userMenu.visible && (
                                <div style={{
                                    position: 'fixed',
                                    top: userMenu.y,
                                    left: userMenu.x,
                                    background: '#fff',
                                    boxShadow: '0 10px 25px rgba(0,0,0,0.1)',
                                    borderRadius: '12px',
                                    padding: '0.5rem',
                                    zIndex: 1000,
                                    minWidth: '180px',
                                    border: '1px solid #e2e8f0',
                                    animation: 'fadeIn 0.2s ease-out'
                                }}>
                                    <button
                                        onClick={() => { setIsAccountModalOpen(true); setUserMenu({ ...userMenu, visible: false }); }}
                                        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 1rem', background: 'none', border: 'none', borderRadius: '6px', color: '#1e293b', fontWeight: '600', cursor: 'pointer', transition: 'all 0.2s' }}
                                        className="context-menu-item"
                                    >
                                        <Info size={18} color="#6366f1" />
                                        <span>{t('account_info')}</span>
                                    </button>
                                    <button
                                        onClick={() => { setIsPasswordModalOpen(true); setUserMenu({ ...userMenu, visible: false }); }}
                                        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.75rem 1rem', background: 'none', border: 'none', borderRadius: '6px', color: '#1e293b', fontWeight: '600', cursor: 'pointer', transition: 'all 0.2s' }}
                                        className="context-menu-item"
                                    >
                                        <Lock size={18} color="#f59e0b" />
                                        <span>{t('change_password')}</span>
                                    </button>
                                    <div style={{ height: '1px', background: '#f1f5f9', margin: '0.4rem 0' }}></div>
                                    <button
                                        onClick={logout}
                                        style={{
                                            width: '100%',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                            padding: '0.75rem 1rem',
                                            background: 'none',
                                            border: 'none',
                                            borderRadius: '6px',
                                            color: '#ef4444',
                                            fontWeight: '600',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s'
                                        }}
                                        className="context-menu-item"
                                    >
                                        <LogOut size={18} />
                                        <span>{t('logout')}</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </header>

                <AccountInfoModal isOpen={isAccountModalOpen} onClose={() => setIsAccountModalOpen(false)} user={user} />
                <ChangePasswordModal isOpen={isPasswordModalOpen} onClose={() => setIsPasswordModalOpen(false)} />

                <div style={{ padding: '1.5rem' }}>
                    {children}
                </div>
            </main>
        </div>
    );
};

const App = () => {
    const { t } = useLanguage();
    return (
        <AuthProvider>
            <Router>
                <Routes>
                    <Route path="/login" element={<div style={{ paddingTop: '5rem' }}><Login /></div>} />
                    <Route path="/register" element={<div style={{ paddingTop: '5rem' }}><Register /></div>} />

                    <Route path="/" element={<PrivateRoute><MainLayout><Dashboard /></MainLayout></PrivateRoute>} />
                    <Route path="/equipment" element={<PrivateRoute><MainLayout><Equipment /></MainLayout></PrivateRoute>} />
                    <Route path="/transactions" element={<PrivateRoute><MainLayout><Transactions /></MainLayout></PrivateRoute>} />
                    <Route path="/spare-parts" element={<PrivateRoute><MainLayout><SpareParts /></MainLayout></PrivateRoute>} />
                    <Route path="/calibrations" element={<PrivateRoute><MainLayout><Calibrations /></MainLayout></PrivateRoute>} />
                    <Route path="/assign-location" element={<PrivateRoute><MainLayout><AssignLocation /></MainLayout></PrivateRoute>} />
                    <Route path="/repairs" element={<PrivateRoute><MainLayout><Repairs /></MainLayout></PrivateRoute>} />

                    <Route path="/locations" element={<PrivateRoute adminOnly={true}><MainLayout><LocationManager /></MainLayout></PrivateRoute>} />
                    <Route path="/categories" element={<PrivateRoute adminOnly={true}><MainLayout><CategoryManager /></MainLayout></PrivateRoute>} />
                    <Route path="/users" element={<PrivateRoute adminOnly={true}><MainLayout><UserManagement /></MainLayout></PrivateRoute>} />
                    <Route path="/settings" element={<PrivateRoute><MainLayout><div className="glass-card">{t('settings_page')}</div></MainLayout></PrivateRoute>} />

                    {/* Placeholder for order routes */}
                    <Route path="/orders/history" element={<PrivateRoute><MainLayout><div className="glass-card"><h3>{t('order_history')}</h3><p>Đang phát triển...</p></div></MainLayout></PrivateRoute>} />
                    <Route path="/orders/progress" element={<PrivateRoute><MainLayout><div className="glass-card"><h3>{t('order_progress')}</h3><p>Đang phát triển...</p></div></MainLayout></PrivateRoute>} />

                    <Route path="*" element={<Navigate to="/" />} />
                </Routes>
            </Router>
        </AuthProvider>
    );
};

export default App;
