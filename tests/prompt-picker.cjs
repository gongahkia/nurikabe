// Run with a Vite server on 127.0.0.1:1420. Uses synthetic prompts and AI responses.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const prompts = [
  { id: 1, name: 'Code review', prompt: 'Use TypeScript.\nExplain tradeoffs.' },
  { id: 2, name: 'Concise', prompt: 'Answer in two sentences.' },
];

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1120, height: 900 } });
    await context.addInitScript((rows) => {
      let nextId = 1;
      const callbacks = {};
      const events = {};
      window.calls = [];
      window.promptRows = rows;
      localStorage.setItem('curl_selected_ai_provider', JSON.stringify({
        provider: 'openai', variables: { api_key: 'fixture-key', model: 'fixture-model' },
      }));
      localStorage.setItem('system_prompt', 'Base instruction');
      localStorage.setItem('selected_system_prompt_id', '1');
      localStorage.setItem('chat_history_migrated_to_sqlite', 'true');
      window.emitTest = (name, payload) => callbacks[events[name]]?.({ event: name, payload, id: 1 });
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'dashboard' }, currentWebview: { label: 'dashboard' } },
        transformCallback: (fn) => { const id = nextId++; callbacks[id] = fn; return id; },
        unregisterCallback: (id) => delete callbacks[id],
        invoke: async (cmd, args = {}) => {
          window.calls.push({ cmd, args });
          if (cmd === 'plugin:event|listen') { events[args.event] = args.handler; return nextId++; }
          if (cmd === 'plugin:sql|load') return 'sqlite:huh.db';
          if (cmd === 'plugin:sql|select') {
            if (args.query.includes('system_prompts')) {
              if (window.failPrompts) throw new Error('Synthetic database failure');
              return window.promptRows;
            }
            if (args.query.includes('FROM conversations')) {
              if (window.savedConversation) {
                const saved = window.savedConversation;
                return [{ id: saved.id, title: saved.title, created_at: saved.createdAt, updated_at: saved.updatedAt }];
              }
              return [{ id: 'fixture-chat', title: 'Fixture chat', created_at: 1, updated_at: 1 }];
            }
            if (args.query.includes('FROM messages')) {
              return (window.savedConversation?.messages || []).map((message) => ({
                ...message, conversation_id: window.savedConversation.id, attached_files: null,
              }));
            }
            return [];
          }
          if (cmd === 'save_conversation_atomic') { window.savedConversation = args.conversation; return null; }
          if (cmd === 'plugin:sql|execute') {
            if (args.query.includes('SELECT ?, ? WHERE NOT EXISTS')) {
              const [name, prompt] = args.values;
              if (!window.promptRows.some((row) => row.name.toLowerCase() === name.toLowerCase() || row.prompt.trim() === prompt)) {
                window.promptRows.push({ id: Math.max(0, ...window.promptRows.map((row) => row.id)) + 1, name, prompt });
              }
            }
            return [1, 1];
          }
          if (cmd === 'check_system_audio_access') return true;
          if (cmd === 'get_capture_status') return false;
          if (cmd === 'get_input_devices' || cmd === 'get_output_devices') return [];
          if (cmd === 'get_vad_config') return { enabled: true };
          if (cmd === 'get_app_version') return '0.1.9-test';
          if (cmd === 'plugin:window|outer_position') return { x: 0, y: 0 };
          if (cmd === 'plugin:window|outer_size') return { width: 1120, height: 900 };
          if (cmd === 'plugin:window|scale_factor') return 1;
          return null;
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    }, prompts);

    const requests = [];
    await context.route('https://api.openai.com/**', async (route) => {
      requests.push(JSON.parse(route.request().postData()));
      await route.fulfill({
        status: 200, contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"Fixture answer"}}]}\n\ndata: [DONE]\n\n',
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:1420/');
    const input = page.getByPlaceholder('Ask me anything or @...');
    const list = page.getByRole('listbox', { name: 'System prompts', exact: true });
    assert.equal(await page.getByRole('button', { name: 'Insert system prompt', exact: true }).count(), 0);
    await input.fill('Explain the algorithm @code');
    await page.getByRole('option', { name: 'Code review', exact: true }).waitFor();
    assert.equal(await list.getByRole('option').count(), 1);
    await page.waitForFunction(() => window.calls.some((c) => c.cmd === 'set_window_height' && c.args.height === 600));
    const originalSystemPrompt = await page.evaluate(() => localStorage.getItem('system_prompt'));
    await input.press('Enter');
    const firstDraft = prompts[0].prompt + '\n\nExplain the algorithm';
    assert.equal(await input.inputValue(), firstDraft);
    assert.equal(requests.length, 0, 'Selecting with Enter does not send');
    assert.equal(await page.evaluate(() => localStorage.getItem('system_prompt')), originalSystemPrompt);
    await input.press('End');
    await input.pressSequentially(' efficiently');
    assert.equal(await input.inputValue(), firstDraft + ' efficiently', 'Editing retains multiline prompt text');
    await input.press('Enter');
    await page.getByText('Fixture answer', { exact: true }).first().waitFor();
    assert.equal(requests.length, 1);
    assert.ok(JSON.stringify(requests[0]).includes('Explain the algorithm efficiently'));
    assert.ok(JSON.stringify(requests[0]).includes('Use TypeScript.\\nExplain tradeoffs.'));
    await page.getByRole('button', { name: 'View Current Conversation', exact: true }).click();
    await page.getByText('fixture-model', { exact: true }).first().waitFor();
    assert.equal(await page.getByText('fixture-model', { exact: true }).first().evaluate((el) => getComputedStyle(el).textTransform), 'none');
    await page.keyboard.press('Escape');

    // Clicking an option while the response panel is open must preserve the draft.
    await input.fill('Follow up @co');
    await page.getByRole('option', { name: 'Code review', exact: true }).click();
    assert.equal(await input.inputValue(), prompts[0].prompt + '\n\nFollow up');
    assert.equal(requests.length, 1);

    await input.fill('mail@example.com');
    await list.waitFor({ state: 'hidden' });
    await input.fill('@missing');
    await page.getByText('No matching prompts.', { exact: true }).waitFor();
    await input.press('Enter');
    assert.equal(requests.length, 1, 'An empty picker never sends accidentally');
    await input.press('Escape');
    await list.waitFor({ state: 'hidden' });
    assert.equal(await input.inputValue(), '@missing');

    await input.fill('Existing question @');
    await page.getByRole('option', { name: 'Pair Programming', exact: true }).waitFor();
    await page.getByRole('option', { name: 'Technical Discussion', exact: true }).waitFor();
    await page.getByRole('option', { name: 'Concise', exact: true }).waitFor();
    await input.press('ArrowDown');
    await input.press('Tab');
    assert.equal(await input.inputValue(), prompts[1].prompt + '\n\nExisting question');

    await page.evaluate(() => window.promptRows.push({ id: 99, name: 'New prompt', prompt: 'Fresh instructions.' }));
    await input.fill('@');
    await page.getByRole('option', { name: 'New prompt', exact: true }).waitFor();
    await input.press('Escape');
    await page.evaluate(() => { window.failPrompts = true; });
    await input.fill('');
    await input.press('@');
    await page.getByText('Couldn’t load system prompts.', { exact: true }).waitFor();
    await input.press('Escape');
    await page.evaluate(() => { window.failPrompts = false; window.promptRows = []; });
    await input.fill('');
    await input.press('@');
    await page.getByText('Create a prompt in Settings → System prompts.', { exact: true }).waitFor();
    await input.press('Escape');

    // The conversation editor uses the same picker and normal send path.
    await page.goto('http://127.0.0.1:1420/chats/view/fixture-chat');
    const editor = page.getByPlaceholder('Type a message...');
    await editor.fill('Review this @co');
    await page.getByRole('option', { name: 'Code review', exact: true }).click();
    assert.equal(await editor.inputValue(), prompts[0].prompt + '\n\nReview this');
    assert.equal(requests.length, 1);
    await editor.press('Shift+Enter');
    assert.equal(requests.length, 1);
    await page.getByTitle('Send message', { exact: true }).click();
    await page.getByText('Fixture answer', { exact: true }).first().waitFor().catch(async (error) => {
      console.error('Editor failure:', await page.locator('body').innerText(), 'requests:', requests, 'errors:', errors);
      throw error;
    });
    assert.equal(requests.length, 2);
    assert.ok(JSON.stringify(requests[1]).includes('Review this'));

    // An old globally selected prompt and browsing/editing the library never affect a new chat.
    await page.goto('http://127.0.0.1:1420/system-prompts');
    await page.getByText('Code review', { exact: true }).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.goto('http://127.0.0.1:1420/');
    const chat = page.getByPlaceholder('Ask me anything or @...');
    const send = async (text) => {
      const saves = await page.evaluate(() => window.calls.filter((c) => c.cmd === 'save_conversation_atomic').length);
      await chat.fill(text);
      await chat.press('Enter');
      await page.waitForFunction((before) => window.calls.filter((c) => c.cmd === 'save_conversation_atomic').length > before, saves);
      await page.waitForFunction(() => document.querySelector('textarea[placeholder="Ask me anything or @..."]').value === '');
      return requests[requests.length - 1];
    };
    const clean = await send('A clean new question');
    assert.ok(!JSON.stringify(clean).includes(prompts[0].prompt.split('\n')[0]));
    assert.ok(!JSON.stringify(clean).includes('Base instruction'));

    await chat.fill('Scoped question @code');
    await page.getByRole('option', { name: 'Code review', exact: true }).click();
    const scopedDraft = await chat.inputValue();
    const scoped = await send(scopedDraft);
    assert.ok(JSON.stringify(scoped).includes('Use TypeScript.'));
    const followUp = await send('Continue the same conversation');
    assert.ok(JSON.stringify(followUp).includes('Use TypeScript.'), 'An intentional @ insert remains in the same chat history');
    await chat.press('Meta+k');
    await page.getByText('fixture-model', { exact: true }).first().waitFor();
    await chat.press('Meta+k');

    await page.evaluate(() => window.dispatchEvent(new CustomEvent('newConversation')));
    const fresh = await send('A separate new conversation');
    assert.ok(!JSON.stringify(fresh).includes('Use TypeScript.'), 'A new conversation does not inherit an @ insert');
    assert.ok(requests.every((request) => !JSON.stringify(request).includes('Base instruction')), 'Legacy global selection is ignored in both composers');
    assert.deepEqual(errors, []);
    fs.mkdirSync('tests/artifacts', { recursive: true });
    fs.writeFileSync('tests/artifacts/prompt-picker-results.json', JSON.stringify({
      passed: true, typedAtOnly: true, keyboardAndMouse: true,
      preservesMultilineDraft: true, noAutoSend: true, refreshesSavedPrompts: true,
      handlesEmptyAndFailure: true, bothComposers: true, errors,
      noGlobalPrompt: true, preservesSameChatHistory: true, newChatStartsClean: true,
    }, null, 2));
    console.log('Prompt picker passed: both composers, picker controls, explicit prompts retained in history, and new chats ignore legacy global prompts.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exit(1); });
