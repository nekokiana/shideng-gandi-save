/* Gandi 3 editor plugin. Install this script in Settings > Plugins.
 * The portable code remains owned by the Scratch stage (see passport.py).
 * Only completed, validated game state is mirrored into plugin settings.
 */
(function () {
    'use strict';

    const marker = 'shideng-save-v2';
    const fields = ['v_进度', 'v_解锁', 'v_牌手', 'v_周目', 'v_静音', 'l_缺页'];
    const unlocks = [1, 2, 3, 5, 5, 7, 8, 9];
    const slot = 'checkpoint';

    // The 12-digit portable code omits preferences. Keep mute separately.
    function encode([progress, count, hero, cycle, mute, missing]) {
        if (![progress, count, hero, cycle, mute].every(Number.isInteger) ||
            progress < 0 || progress > 7 || cycle < 1 || cycle > 9999 ||
            count !== (cycle === 1 ? unlocks[progress] : 9) || hero < 1 || hero > count ||
            ![0, 1].includes(mute) || missing.length !== 7 ||
            !missing.every(flag => flag === 0 || flag === 1)) return null;
        const bits = missing.reduce((n, flag, i) => n + (flag << i), 0);
        const n = 2000000000 + ((((cycle * 8 + progress) * 9 + count - 1) * 9 + hero - 1) * 128 + bits);
        return String(n * 100 + n % 97) + '.' + mute;
    }

    function decode(saved) {
        if (typeof saved !== 'string' || !/^\d{12}\.[01]$/.test(saved)) return null;
        let n = Number(saved.slice(0, 10)) - 2000000000;
        const take = radix => {
            const digit = n % radix;
            n = Math.floor(n / radix);
            return digit;
        };
        const bits = take(128), hero = take(9) + 1, count = take(9) + 1, progress = take(8);
        const values = [progress, count, hero, n, Number(saved[13]),
            Array.from({length: 7}, (_, i) => (bits >> i) & 1)];
        // Re-encoding checks the modulo-97 digits as well as chapter / unlock consistency.
        return encode(values) === saved ? values : null;
    }

    function snapshot(vars) {
        return encode(fields.map(key => {
            const value = vars[key].value;
            return key === 'l_缺页' ? value.map(Number) : Number(value);
        }));
    }

    window.ShidengChronicleSave = {
        id: 'shideng.save',
        name: '拾灯纪 · 灯簿',
        description: '绿旗恢复本机进度，自动记录章节、牌手、缺页和静音。顶栏复制存档码，游戏内可预览并确认读取。',
        setup(ctx) {
            const {events, lifecycle, notifications, collaboration} = ctx.editor;
            const runtime = ctx.vm.runtime;
            let session = null, entry = null, nextCheck = 0;

            function project() {
                // Global Variable objects are shared across Gandi scenes. Never
                // hold on to a stage object across a project load or scene switch.
                const vars = runtime.getTargetForStage()?.variables;
                if (vars?.v_灯簿标识?.value !== marker ||
                    !fields.every(key => vars[key] && !vars[key].isCloud) ||
                    !Array.isArray(vars.l_缺页.value) ||
                    collaboration.status().active || !collaboration.canEdit('edit.blocks')) return null;
                return vars;
            }

            async function copy() {
                const vars = project();
                if (!vars) return;
                const record = snapshot(vars);
                if (!record) return notifications.warn('当前进度尚未就绪，请稍后重试。');
                const code = record.slice(0, 12);
                try {
                    await navigator.clipboard.writeText(code);
                    if (!lifecycle.disposed) notifications.success('已复制 12 位存档码，可在游戏内预览并读取。');
                } catch {
                    if (!lifecycle.disposed) notifications.info('无法访问剪贴板。当前存档码为 ' + code);
                }
            }

            function refreshEntry() {
                const vars = project();
                if (!vars) {
                    session = null;
                    entry?.dispose();
                    entry = null;
                } else if (!entry) {
                    entry = ctx.registerEntry({
                        id: 'copy',
                        label: '复制《拾灯纪》存档码',
                        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2"/></svg>',
                        onClick: copy
                    });
                }
                return vars;
            }

            function suspend(message) {
                session = null;
                notifications.warn(message + ' 本次自动存档已暂停，可手动复制存档码。');
            }

            // PROJECT_START runs synchronously before the flag hats calculate
            // the chapter. Never restore on SCENE_SWITCHED or during a preview.
            function start() {
                session = null;
                const vars = refreshEntry();
                if (!vars) return;
                const saved = ctx.settings.get(slot, null);
                if (saved !== null) {
                    const values = decode(saved);
                    if (!values) return suspend('《拾灯纪》本地存档校验失败。');
                    fields.forEach((key, i) => { vars[key].value = values[i]; });
                }
                session = {marker: vars.v_灯簿标识, saved};
                nextCheck = 0;
            }

            function save() {
                if (!session) return;
                const vars = project();
                if (!vars || vars.v_灯簿标识 !== session.marker) {
                    session = null;
                    return;
                }
                const record = snapshot(vars);
                if (!record || record === session.saved) return;
                // The editor scopes settings by plugin id. It swallows browser
                // storage errors, so read back each changed checkpoint.
                if (ctx.settings.get(slot, null) !== session.saved) {
                    return suspend('另一个窗口已更改进度，请重新点击绿旗。');
                }
                ctx.settings.set(slot, record);
                if (ctx.settings.get(slot, null) !== record) return suspend('本机无法保存《拾灯纪》进度。');
                session.saved = record;
            }

            events.onRuntime('PROJECT_LOADED', () => {
                session = null;
                refreshEntry();
            });
            events.onRuntime('PROJECT_START', start);
            events.onRuntime('AFTER_EXECUTE', () => {
                if (!session || performance.now() < nextCheck) return;
                nextCheck = performance.now() + 200;
                save();
            });
            events.onRuntime('PROJECT_STOP_ALL', () => {
                save();
                session = null;
            });
            lifecycle.listen(window, 'pagehide', save);
            lifecycle.listen(document, 'visibilitychange', () => { if (document.hidden) save(); });
            collaboration.subscribe(refreshEntry);
            // Installing mid-session exposes copy immediately but waits for
            // the next green flag before touching an existing checkpoint.
            refreshEntry();
            // The editor disposes all managed listeners and entries after teardown.
            return save;
        }
    };
})();
