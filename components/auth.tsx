'use client';
import Link from 'next/link';
import { ThemeButton } from './theme';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
  GraduationCap,
  Presentation,
  UserRoundPlus,
} from 'lucide-react';
import { api, messageOf } from '@/lib/http';
import { demo, type InviteInfo, type Me, type Role } from '@/lib/types';
import { Avatar, Button, cn, ErrorNote, Field, IconButton, Loading, Mark, useAction } from './ui';

import { Chalk } from './chalk';
export function Auth({
  token,
  me,
  canDemo,
  restricted,
  register,
  onSuccess,
  onLogout,
}: {
  token?: string;
  me: Me | null;
  canDemo: boolean;
  restricted: boolean;
  register: boolean;
  onSuccess: () => void;
  onLogout: () => Promise<void>;
}) {
  const [signup, setSignup] = useState(register || !!token);
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [role, setRole] = useState<Role>(token ? 'STUDENT' : 'TEACHER');
  const [show, setShow] = useState(false);
  const action = useAction();
  useEffect(() => {
    if (!token) return;
    let active = true;
    api<InviteInfo>('invites/' + encodeURIComponent(token))
      .then((x) => {
        if (active) setInvite(x);
      })
      .catch((e) => {
        if (active) setInviteError(messageOf(e));
      });
    return () => {
      active = false;
    };
  }, [token]);
  async function login(data: object, create = false) {
    await action.run(async () => {
      await api(create ? 'register' : 'login', {
        ...data,
        invite: token,
        role,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow',
      });
      onSuccess();
    });
  }
  return (
    <main className="auth-page">
      <section className="auth-main">
        <div className="auth-brand">
          <Mark />
        </div>
        <ThemeButton />
        <div className="auth-body">
          {token && !invite ? (
            inviteError ? (
              <div className="form-stack">
                <h1>Ссылка недоступна</h1>
                <p className="muted">{inviteError}</p>
                <Button asChild>
                  <Link href="/">На главную</Link>
                </Button>
              </div>
            ) : (
              <Loading>Проверяем приглашение…</Loading>
            )
          ) : (
            <>
              {invite && (
                <div className="invite-note">
                  <UserRoundPlus size={19} />
                  <span>
                    <strong>{invite.name}</strong> приглашает вас на занятия
                    {invite.restricted ? '. Используйте почту, для которой создана ссылка.' : '.'}
                  </span>
                </div>
              )}
              {me && invite ? (
                <div className="form-stack">
                  <h1>Приглашение на занятия</h1>
                  <div className="flex items-center gap-3">
                    <Avatar person={me} />
                    <span>
                      {me.name}
                      <br />
                      <small className="muted">{me.email}</small>
                    </span>
                  </div>
                  {me.role === 'STUDENT' ? (
                    <Button
                      size="lg"
                      busy={action.busy}
                      onClick={() =>
                        action.run(async () => {
                          await api('invites/accept', { token });
                          onSuccess();
                        })
                      }
                    >
                      Принять приглашение
                      <ArrowRight />
                    </Button>
                  ) : (
                    <p className="muted">
                      У вас открыт кабинет преподавателя. Для принятия приглашения войдите под аккаунтом
                      ученика.
                    </p>
                  )}
                  <ErrorNote message={action.error} />
                  <Button variant="secondary" onClick={() => action.run(onLogout)}>
                    Сменить аккаунт
                  </Button>
                </div>
              ) : (
                <>
                  <h1>
                    {signup
                      ? restricted && !token
                        ? 'Кабинет преподавателя'
                        : 'Создать аккаунт'
                      : 'С возвращением!'}
                  </h1>
                  <p className="auth-subtitle">
                    {signup ? 'Уже есть аккаунт?' : 'Впервые в Штрихе?'}{' '}
                    <button
                      onClick={() => {
                        setSignup(!signup);
                        action.setError('');
                      }}
                    >
                      {signup ? 'Войти' : 'Зарегистрироваться'}
                    </button>
                  </p>
                  <form
                    className="form-stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void login(Object.fromEntries(new FormData(e.currentTarget)), signup);
                    }}
                  >
                    {signup && !invite && restricted && (
                      <p className="muted">Вы ученик? Откройте персональную ссылку от преподавателя.</p>
                    )}
                    {signup && !invite && !restricted && (
                      <div className="role-picker" role="group" aria-label="Роль">
                        <button
                          type="button"
                          onClick={() => setRole('TEACHER')}
                          aria-pressed={role === 'TEACHER'}
                        >
                          <Presentation size={17} />
                          Преподаватель
                        </button>
                        <button
                          type="button"
                          onClick={() => setRole('STUDENT')}
                          aria-pressed={role === 'STUDENT'}
                        >
                          <GraduationCap size={19} />
                          Ученик
                        </button>
                      </div>
                    )}
                    {signup && (
                      <Field label="Имя и фамилия">
                        <input
                          name="name"
                          autoComplete="name"
                          placeholder="Например, Анна Орлова"
                          required
                          maxLength={70}
                          pattern=".*\S.*"
                        />
                      </Field>
                    )}
                    <Field label="Электронная почта">
                      <input
                        type="email"
                        name="email"
                        placeholder="name@example.ru"
                        autoComplete="email"
                        required
                        maxLength={254}
                      />
                    </Field>
                    <div className="field">
                      <span>
                        <label htmlFor="password">Пароль</label>
                      </span>
                      <div className="password-wrap">
                        <input
                          id="password"
                          name="password"
                          type={show ? 'text' : 'password'}
                          placeholder={signup ? 'Минимум 8 символов' : 'Введите пароль'}
                          minLength={8}
                          maxLength={128}
                          required
                          autoComplete={signup ? 'new-password' : 'current-password'}
                        />
                        <IconButton
                          label={show ? 'Скрыть пароль' : 'Показать пароль'}
                          onClick={() => setShow(!show)}
                        >
                          {show ? <EyeOff /> : <Eye />}
                        </IconButton>
                      </div>
                    </div>
                    {signup && !invite && restricted && (
                      <Field label="Код преподавателя">
                        <input
                          type="password"
                          autoComplete="one-time-code"
                          name="teacherCode"
                          required
                          maxLength={128}
                          placeholder="Код для создания кабинета"
                        />
                      </Field>
                    )}
                    <ErrorNote message={action.error} />
                    <Button type="submit" size="lg" busy={action.busy}>
                      {signup ? (invite ? 'Принять приглашение' : 'Зарегистрироваться') : 'Войти'}
                      <ArrowRight />
                    </Button>
                  </form>
                  {canDemo && !invite && !signup && (
                    <div className="demo-options">
                      <div>
                        <span>Демо-вход</span>
                      </div>
                      <div>
                        {(['teacher', 'student'] as const).map((key) => (
                          <button
                            key={key}
                            disabled={action.busy}
                            className={cn('demo-login', key)}
                            onClick={() => login({ email: demo[key], password: demo.password })}
                          >
                            {key === 'teacher' ? <Presentation /> : <BookOpen />}
                            {key === 'teacher' ? 'Преподаватель' : 'Ученик'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </section>
      <section className="auth-art">
        <div className="art-inner">
          <Chalk />
          <div>
            <h2>
              Учитесь вместе
              <br />
              на одной <em>доске</em>
            </h2>
            <p>Видеосвязь, расписание и домашние задания рядом. От первого урока до результата.</p>
          </div>
        </div>
      </section>
    </main>
  );
}
