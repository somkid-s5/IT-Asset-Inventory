import axios from 'axios';

const getBaseUrl = () => {
    if (process.env.NEXT_PUBLIC_API_URL) {
        return process.env.NEXT_PUBLIC_API_URL;
    }
    if (typeof window !== 'undefined') {
        // Keep browser requests same-origin. The native HTTP dev server
        // proxies /api to the backend, while the production gateway already
        // owns that route. This also keeps known-link requests and uploaded
        // image URLs on the same origin without changing backend auth.
        return '/api';
    }
    return 'http://backend:3001/api';
};

const api = axios.create({
    baseURL: getBaseUrl(),
    headers: {
        'Content-Type': 'application/json',
    },
    withCredentials: true, // Send cookies with requests
});

// Retry logic with exponential backoff
const MAX_RETRIES = 3;
const RETRY_DELAY = 1000; // 1 second

api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const config = error.config;

        // Authentication failures redirect to login; ordinary 403 responses
        // must remain available to query-state consumers as Forbidden.
        if (error.response?.status === 401 || error.response?.status === 403) {
            if (typeof window !== 'undefined') {
                const errCode = error.response?.data?.message?.code;
                if (errCode === 'PASSWORD_CHANGE_REQUIRED') {
                    if (window.location.pathname !== '/dashboard/profile') {
                        window.location.href = '/dashboard/profile?forceChangePassword=true';
                    }
                } else if (error.response?.status === 401) {
                    localStorage.removeItem('user');
                    if (window.location.pathname !== '/login') {
                        const pathname = window.location.pathname;
                        const isDashboardRoute = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
                        const returnTo = isDashboardRoute
                            ? `${pathname}${window.location.search}${window.location.hash}`
                            : undefined;
                        window.location.href = returnTo
                            ? `/login?returnTo=${encodeURIComponent(returnTo)}`
                            : '/login';
                    }
                }
            }
            return Promise.reject(error);
        }

        // Don't retry if method is not in retryMethods
        const retryMethods = ['get', 'put', 'patch', 'delete'];
        if (!config.method || !retryMethods.includes(config.method)) {
            return Promise.reject(error);
        }

        // Check if we have retries left
        config.retryCount = config.retryCount || 0;
        if (config.retryCount >= MAX_RETRIES) {
            return Promise.reject(error);
        }

        // Increment retry count
        config.retryCount += 1;

        // Calculate delay with exponential backoff
        const delay = RETRY_DELAY * Math.pow(2, config.retryCount - 1);

        // Wait before retrying
        await new Promise((resolve) => setTimeout(resolve, delay));

        // Retry the request
        return api(config);
    }
);

export default api;
