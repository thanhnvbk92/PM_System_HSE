import React, { createContext, useState, useEffect, useContext } from 'react';
import axios from 'axios';

const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const token = localStorage.getItem('pms_token');
        const storedUser = localStorage.getItem('pms_user');
        if (!token || !storedUser) {
            setLoading(false);
            return;
        }
        setUser(JSON.parse(storedUser));
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
        // Lấy cookie đăng nhập để thẻ <img> tải được ảnh trong /uploads (token hết hạn thì interceptor đăng xuất)
        axios.post('/api/auth/session').catch(() => { }).finally(() => setLoading(false));
    }, []);

    const login = (token, userData) => {
        localStorage.setItem('pms_token', token);
        localStorage.setItem('pms_user', JSON.stringify(userData));
        setUser(userData);
        axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    };

    const logout = () => {
        axios.post('/api/auth/logout').catch(() => { });
        localStorage.removeItem('pms_token');
        localStorage.removeItem('pms_user');
        setUser(null);
        delete axios.defaults.headers.common['Authorization'];
    };

    // Token hết hạn/không hợp lệ: đăng xuất để PrivateRoute đưa về trang login
    useEffect(() => {
        const id = axios.interceptors.response.use(
            res => res,
            err => {
                const url = err.config?.url || '';
                if (err.response?.status === 401 && !url.includes('/api/auth/login')) logout();
                return Promise.reject(err);
            }
        );
        return () => axios.interceptors.response.eject(id);
    }, []);

    return (
        <AuthContext.Provider value={{ user, login, logout, loading }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);
