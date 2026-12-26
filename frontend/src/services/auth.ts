
import { apiUrl } from './api';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

interface AuthResponse {
  token: string;
  user: User;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(url), options);
  const data = await response.json();

  if (!response.ok) {
    const messages: Record<string, string> = {
      invalid_input: 'Please check your information.',
      email_taken: 'This email is already registered.',
      invalid_credentials: 'Incorrect email or password.',
      unauthorized: 'Your session has expired. Please sign in again.',
    };

    throw new Error(messages[data.error] || 'Something went wrong.');
  }

  return data as T;
}

function saveAuth(data: AuthResponse) {
  localStorage.setItem('token', data.token);
  localStorage.setItem('user', JSON.stringify(data.user));
  return data;
}

export async function login(email: string, password: string) {
  const data = await request<AuthResponse>('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  return saveAuth(data);
}

export async function signup(name: string, email: string, password: string) {
  const data = await request<AuthResponse>('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });

  return saveAuth(data);
}

export async function getCurrentUser(): Promise<User> {
  const token = localStorage.getItem('token');

  if (!token) {
    throw new Error('No login session');
  }

  try {
    const data = await request<{ user: User }>('/api/me', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    localStorage.setItem('user', JSON.stringify(data.user));
    return data.user;
  } catch (error) {
    // Permit read-only offline scorecard access using the last signed-in identity.
    // Never restore admin UI while offline; all privileged actions still require the server.
    if (!navigator.onLine) {
      const saved = localStorage.getItem('user');
      if (saved) {
        try {
          const user = JSON.parse(saved) as User;
          if (user.id && user.email && user.name) return { ...user, role: 'fan' };
        } catch {
          localStorage.removeItem('user');
        }
      }
    }
    throw error;
  }
}

export function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
}
export async function authFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const token = localStorage.getItem('token');

  const headers = new Headers(options.headers);

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  return fetch(apiUrl(url), {
    ...options,
    headers,
  });
}