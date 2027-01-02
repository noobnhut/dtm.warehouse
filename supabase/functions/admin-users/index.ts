// Supabase Edge Function: admin-users
// Handles manager-only privileged Auth operations (create user & reset password)
// using SUPABASE_SERVICE_ROLE_KEY strictly on the server side.
//
// Deploy: supabase functions deploy admin-users

import { createClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_ALLOW_HEADERS = [
  'authorization',
  'x-client-info',
  'apikey',
  'content-type',
  'x-retry-count',
  'traceparent',
  'tracestate',
  'baggage',
].join(', ');

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const rawAllowed = (Deno.env.get('ALLOWED_ORIGIN') ?? '').trim();
  const allowedList = rawAllowed
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
  const reqOrigin = normalizeOrigin(req.headers.get('origin') ?? '');

  let allowOrigin = '*';
  if (allowedList.length > 0 && !allowedList.includes('*')) {
    allowOrigin = reqOrigin && allowedList.includes(reqOrigin) ? reqOrigin : allowedList[0];
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': DEFAULT_ALLOW_HEADERS,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const emailDomain = (Deno.env.get('APP_EMAIL_DOMAIN') ?? 'quetdon.local').toLowerCase();

    if (!supabaseUrl || !serviceKey) {
      return new Response(JSON.stringify({ error: 'Server missing Supabase secrets' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const authHeader = req.headers.get('Authorization') ?? '';
    const token = authHeader.replace(/^Bearer\s+/i, '');
    if (!token) {
      return new Response(JSON.stringify({ error: 'Chưa đăng nhập' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: callerAuth, error: callerErr } = await admin.auth.getUser(token);
    if (callerErr || !callerAuth.user) {
      return new Response(JSON.stringify({ error: 'Phiên đăng nhập không hợp lệ' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: callerProfile } = await admin
      .from('profiles')
      .select('id, username, display_name, role, is_active')
      .eq('auth_user_id', callerAuth.user.id)
      .maybeSingle();

    if (!callerProfile || !callerProfile.is_active || callerProfile.role !== 'quản lý') {
      return new Response(JSON.stringify({ error: 'Chỉ quản lý mới có quyền thực hiện thao tác này' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: 'Dữ liệu JSON không hợp lệ.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const action = String(body?.action ?? '');

    if (action === 'create_user') {
      const username = String(body?.username ?? '').trim().toLowerCase();
      const displayName = String(body?.displayName ?? '').trim();
      const password = String(body?.password ?? '');
      const role = body?.role === 'quản lý' ? 'quản lý' : 'nhân viên';

      const isValidShortUsername = /^[a-z0-9._-]{2,50}$/.test(username);
      const isValidEmail = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(username) && username.length <= 120;
      if (!isValidShortUsername && !isValidEmail) {
        return new Response(
          JSON.stringify({
            error:
              'Tên đăng nhập không hợp lệ. Chỉ dùng chữ thường không dấu (a-z), số (0-9), dấu . _ - (2–50 ký tự, không khoảng trắng) hoặc email hợp lệ.',
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      if (!displayName || displayName.length > 60) {
        return new Response(JSON.stringify({ error: 'Tên hiển thị bắt buộc và tối đa 60 ký tự.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (password.length < 8 || password.length > 128) {
        return new Response(JSON.stringify({ error: 'Mật khẩu phải từ 8 đến 128 ký tự.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const email = username.includes('@') ? username : `${username}@${emailDomain}`;
      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          username,
          display_name: displayName,
          role,
          must_change_password: true,
        },
      });

      if (createErr || !created.user) {
        return new Response(JSON.stringify({ error: createErr?.message || 'Không thể tạo tài khoản.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      let { data: profile } = await admin
        .from('profiles')
        .update({ created_by: callerProfile.id, updated_by: callerProfile.id })
        .eq('auth_user_id', created.user.id)
        .select('*')
        .maybeSingle();

      if (!profile) {
        const upserted = await admin
          .from('profiles')
          .upsert(
            {
              auth_user_id: created.user.id,
              username,
              display_name: displayName,
              role,
              is_active: true,
              must_change_password: true,
              created_by: callerProfile.id,
              updated_by: callerProfile.id,
            },
            { onConflict: 'auth_user_id' }
          )
          .select('*')
          .single();
        if (upserted.error) {
          return new Response(
            JSON.stringify({ error: `Đã tạo Auth user nhưng lỗi tạo hồ sơ: ${upserted.error.message}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        profile = upserted.data;
      }

      await admin.from('audit_logs').insert({
        actor_user_id: callerProfile.id,
        actor_username: callerProfile.username,
        actor_display_name: callerProfile.display_name,
        action: 'user.create',
        entity_type: 'user',
        entity_id: String(profile?.id ?? ''),
        entity_code: username,
        details_json: { role, displayName },
      });

      return new Response(JSON.stringify({ ok: true, user: profile }), {
        status: 201,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'reset_password') {
      const profileId = Number(body?.profileId);
      const newPassword = String(body?.newPassword ?? '');
      if (!Number.isInteger(profileId) || profileId <= 0 || newPassword.length < 8 || newPassword.length > 128) {
        return new Response(JSON.stringify({ error: 'Thông tin đặt lại mật khẩu không hợp lệ.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: target } = await admin
        .from('profiles')
        .select('id, auth_user_id, username')
        .eq('id', profileId)
        .maybeSingle();

      if (!target?.auth_user_id) {
        return new Response(JSON.stringify({ error: 'Không tìm thấy tài khoản.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { error: resetErr } = await admin.auth.admin.updateUserById(target.auth_user_id, {
        password: newPassword,
      });
      if (resetErr) {
        return new Response(JSON.stringify({ error: resetErr.message }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      await admin
        .from('profiles')
        .update({ must_change_password: true, updated_by: callerProfile.id, updated_at: new Date().toISOString() })
        .eq('id', target.id);

      await admin.from('audit_logs').insert({
        actor_user_id: callerProfile.id,
        actor_username: callerProfile.username,
        actor_display_name: callerProfile.display_name,
        action: 'user.reset_password',
        entity_type: 'user',
        entity_id: String(target.id),
        entity_code: target.username,
      });

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'Thao tác không được hỗ trợ.' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(
      JSON.stringify({ error: 'Lỗi máy chủ nội bộ. Vui lòng thử lại sau.' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
