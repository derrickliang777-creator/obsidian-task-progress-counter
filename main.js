const { Plugin, PluginSettingTab, Setting, Notice, TFile, Platform, MarkdownView } = require('obsidian');

const DEFAULT_SETTINGS = {
	trackedPaths: [],
	statusBarPath: '',
	completedHeading: '## ✔️ 已完成',
	showStatusBar: true,
	showNoteBanner: true,
	mobileBannerPosition: null,
};

const HORIZONTAL_RULE_RE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s+|$)/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

function cleanPath(path) {
	return String(path || '')
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

function getBodyStart(lines) {
	if (lines.length === 0) return 0;
	const firstLine = lines[0].replace(/^﻿/, '').trim();
	if (firstLine !== '---') return 0;

	for (let i = 1; i < lines.length; i++) {
		const line = lines[i].trim();
		if (line === '---' || line === '...') return i + 1;
	}
	return 0;
}

function getFenceMarker(line) {
	const match = FENCE_RE.exec(line);
	return match ? match[1] : null;
}

/**
 * 在非代码块的正文中查找第一处满足条件的行。
 */
function findUnfencedLine(lines, start, predicate) {
	let fence = null;
	for (let i = start; i < lines.length; i++) {
		const marker = getFenceMarker(lines[i]);

		if (fence) {
			if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
				fence = null;
			}
			continue;
		}

		if (marker) {
			fence = marker;
			continue;
		}

		if (predicate(lines[i], i)) return i;
	}
	return -1;
}

function extractHeadingText(line) {
	const match = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
	return match ? match[2].trim() : null;
}

function normalizeHeadingSetting(value) {
	let heading = String(value || '').trim();
	if (/^#{1,6}\s+/.test(heading)) {
		const text = extractHeadingText(heading);
		if (text !== null) heading = text;
	}
	return heading;
}

function isCompletedHeading(line, completedHeading) {
	const target = normalizeHeadingSetting(completedHeading);
	if (!target) return false;
	return extractHeadingText(line) === target;
}

/**
 * 统计规则：
 * 1. 跳过 YAML frontmatter 和 fenced code block。
 * 2. 从正文第一条水平分隔线（---）之后开始统计。
 * 3. “## ✔️ 已完成”标题之后的任务视为已完成（按分区规则）。
 * 4. 标题之前的 [x] 任务也计入已完成，避免自动移动前的短暂误计。
 * 5. 其余 [ ] 任务计入未完成。
 *
 * @param {string} content
 * @param {string} completedHeading
 * @returns {{open:number,done:number,total:number,percentDone:number,dividerFound:boolean,headingFound:boolean,dividerLine:number|null,headingLine:number|null}}
 */
function analyzeTasks(content, completedHeading) {
	const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
	const bodyStart = getBodyStart(lines);
	const divider = findUnfencedLine(lines, bodyStart, (line) => HORIZONTAL_RULE_RE.test(line));
	const sectionStart = divider >= 0 ? divider + 1 : bodyStart;
	const heading = findUnfencedLine(lines, sectionStart, (line) =>
		isCompletedHeading(line, completedHeading)
	);
	const doneStart = heading >= 0 ? heading + 1 : lines.length;

	let open = 0;
	let done = 0;
	let fence = null;

	for (let i = sectionStart; i < lines.length; i++) {
		const marker = getFenceMarker(lines[i]);

		if (fence) {
			if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
				fence = null;
			}
			continue;
		}

		if (marker) {
			fence = marker;
			continue;
		}

		const match = TASK_RE.exec(lines[i]);
		if (!match) continue;

		const checked = match[1].toLowerCase() === 'x';
		if (i >= doneStart || checked) done += 1;
		else open += 1;
	}

	const total = open + done;
	const percentDone = total === 0 ? 0 : Math.round((done / total) * 1000) / 10;

	return {
		open,
		done,
		total,
		percentDone,
		dividerFound: divider >= 0,
		headingFound: heading >= 0,
		dividerLine: divider >= 0 ? divider + 1 : null,
		headingLine: heading >= 0 ? heading + 1 : null,
	};
}

function formatPercent(value) {
	const number = Number(value) || 0;
	return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

function getNoteName(path) {
	const fileName = cleanPath(path).split('/').pop() || '';
	return fileName.replace(/\.md$/i, '') || '未命名笔记';
}

function normalizeBannerPosition(value) {
	if (!value || typeof value !== 'object') return null;
	const leftRatio = Number(value.leftRatio);
	const topRatio = Number(value.topRatio);
	if (!Number.isFinite(leftRatio) || !Number.isFinite(topRatio)) return null;
	return {
		leftRatio: Math.max(0, Math.min(1, leftRatio)),
		topRatio: Math.max(0, Math.min(1, topRatio)),
	};
}

function isDesktopApp() {
	if (typeof Platform === 'undefined' || !Platform) return true;
	if (typeof Platform.isDesktopApp === 'boolean') return Platform.isDesktopApp;
	if (typeof Platform.isDesktop === 'boolean') return Platform.isDesktop;
	return !Platform.isMobileApp && !Platform.isMobile;
}

function buildSettings(raw) {
	const data = raw || {};
	const hasStoredSettings =
		raw !== null &&
		raw !== undefined &&
		typeof raw === 'object' &&
		Object.keys(raw).length > 0;
	const legacyTarget = cleanPath(data.targetPath);
	let trackedPaths = Array.isArray(data.trackedPaths)
		? data.trackedPaths.map(cleanPath).filter(Boolean)
		: [];

	if (!hasStoredSettings) {
		trackedPaths = [...DEFAULT_SETTINGS.trackedPaths];
	} else if (trackedPaths.length === 0 && legacyTarget) {
		trackedPaths = [legacyTarget];
	}
	trackedPaths = Array.from(new Set(trackedPaths));

	let statusBarPath = hasStoredSettings
		? cleanPath(data.statusBarPath)
		: cleanPath(DEFAULT_SETTINGS.statusBarPath);
	if (!statusBarPath || !trackedPaths.includes(statusBarPath)) {
		statusBarPath = trackedPaths.includes(legacyTarget) ? legacyTarget : trackedPaths[0] || '';
	}

	const settings = {
		trackedPaths,
		statusBarPath,
		completedHeading:
			String(data.completedHeading || '').trim() || DEFAULT_SETTINGS.completedHeading,
		showStatusBar: data.showStatusBar !== false,
		showNoteBanner: data.showNoteBanner !== false,
		mobileBannerPosition: normalizeBannerPosition(data.mobileBannerPosition),
	};

	const needsMigration =
		data.trackedPaths === undefined ||
		data.statusBarPath === undefined ||
		data.targetPath !== undefined;

	return { settings, needsMigration };
}

class TaskProgressCounterPlugin extends Plugin {
	async onload() {
		await this.loadSettings();

		this.statsByPath = new Map();
		this.refreshVersions = new Map();
		this.refreshTimers = new Map();
		this.bannerSyncTimer = null;

		this.isDesktop = isDesktopApp();
		this.statusBarEl = null;
		if (this.isDesktop) {
			this.statusBarEl = this.addStatusBarItem();
			this.statusBarEl.addClass('tpc-statusbar');
			this.registerDomEvent(this.statusBarEl, 'click', () => {
				this.openStatusBarNote();
			});
			this.registerDomEvent(this.statusBarEl, 'keydown', (event) => {
				if (event.key === 'Enter' || event.key === ' ') {
					event.preventDefault();
					this.openStatusBarNote();
				}
			});
		}

		this.addSettingTab(new TaskProgressCounterSettingTab(this.app, this));
		this.registerCommands();
		this.registerVaultEvents();
		this.registerMobileDrawerObserver();

		// 清理旧版本可能遗留的阅读视图内嵌横幅。
		document.querySelectorAll('.tpc-banner[data-tpc-banner]').forEach((banner) => {
			if (!banner.classList.contains('tpc-view-banner')) banner.remove();
		});

		this.applyDisplaySettings();
		this.renderStatusBar();
		this.registerInterval(window.setInterval(() => this.refreshAll(), 60_000));
		this.app.workspace.onLayoutReady(() => {
			this.refreshAll();
			this.syncViewBanners();
		});
	}

	onunload() {
		this.refreshTimers.forEach((timer) => window.clearTimeout(timer));
		this.refreshTimers.clear();
		if (this.bannerSyncTimer) {
			window.clearTimeout(this.bannerSyncTimer);
			this.bannerSyncTimer = null;
		}
		document
			.querySelectorAll('.tpc-banner[data-tpc-banner]')
			.forEach((banner) => banner.remove());
	}

	async loadSettings() {
		const data = await this.loadData();
		const { settings, needsMigration } = buildSettings(data);
		this.settings = settings;
		if (needsMigration) await this.saveSettings();
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	isTracked(path) {
		return this.settings.trackedPaths.includes(cleanPath(path));
	}

	registerCommands() {
		this.addCommand({
			id: 'refresh-task-progress',
			name: '刷新所有文档的任务进度',
			callback: () => this.refreshAll(true),
		});

		this.addCommand({
			id: 'show-task-progress-summary',
			name: '显示状态栏文档的进度摘要',
			callback: () => this.showSummary(),
		});

		this.addCommand({
			id: 'open-task-progress-note',
			name: '打开状态栏显示的文档',
			callback: () => this.openStatusBarNote(),
		});

		this.addCommand({
			id: 'add-active-note-to-task-progress',
			name: '将当前笔记加入任务进度文档列表',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) this.addTrackedPath(file.path);
				return true;
			},
		});

		this.addCommand({
			id: 'set-active-note-as-task-progress-statusbar',
			name: '将当前笔记设为状态栏显示的进度文档',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) {
					this.addTrackedPath(file.path, { setStatusBar: true }).then(() => {
						this.setStatusBarPath(file.path);
					});
				}
				return true;
			},
		});
	}

	registerVaultEvents() {
		const onChanged = (file) => {
			const path = cleanPath(file && file.path);
			if (this.isTracked(path)) this.scheduleRefresh(path);
		};

		this.registerEvent(this.app.vault.on('modify', onChanged));
		this.registerEvent(this.app.vault.on('create', onChanged));
		this.registerEvent(this.app.vault.on('delete', onChanged));

		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				const oldTarget = cleanPath(oldPath);
				const newTarget = cleanPath(file.path);
				const index = this.settings.trackedPaths.indexOf(oldTarget);
				if (index === -1) return;

				this.settings.trackedPaths[index] = newTarget;
				this.settings.trackedPaths = Array.from(new Set(this.settings.trackedPaths));
				if (this.settings.statusBarPath === oldTarget) {
					this.settings.statusBarPath = newTarget;
				}

				const cached = this.statsByPath.get(oldTarget);
				if (cached) {
					this.statsByPath.delete(oldTarget);
					cached.path = newTarget;
					cached.noteName = getNoteName(newTarget);
					this.statsByPath.set(newTarget, cached);
				}

				this.saveSettings();
				this.scheduleRefresh(newTarget, 0);
				this.renderStatusBar();
				this.syncViewBanners();
			})
		);

		this.registerEvent(this.app.workspace.on('file-open', () => this.scheduleBannerSync(40)));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.scheduleBannerSync(40)));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.scheduleBannerSync(40)));
		this.registerDomEvent(window, 'resize', () => {
			if (!this.isDesktop) this.scheduleBannerSync(80);
		});
		if (window.visualViewport) {
			this.registerDomEvent(window.visualViewport, 'resize', () => {
				if (!this.isDesktop) this.scheduleBannerSync(80);
			});
		}
	}

	scheduleBannerSync(delay = 40) {
		if (this.bannerSyncTimer) window.clearTimeout(this.bannerSyncTimer);
		this.bannerSyncTimer = window.setTimeout(() => {
			this.bannerSyncTimer = null;
			this.syncViewBanners();
		}, delay);
	}

	scheduleRefresh(path, delay = 120) {
		const key = cleanPath(path) || '*';
		const existing = this.refreshTimers.get(key);
		if (existing) window.clearTimeout(existing);

		const timer = window.setTimeout(() => {
			this.refreshTimers.delete(key);
			if (key === '*') this.refreshAll();
			else this.refreshPath(key);
		}, delay);

		this.refreshTimers.set(key, timer);
	}

	errorStats(path, errorType, message) {
		return {
			error: errorType,
			message,
			path,
			noteName: getNoteName(path),
			updatedAt: Date.now(),
		};
	}

	async refreshPath(path, options = {}) {
		const normalized = cleanPath(path);
		if (!normalized || !this.isTracked(normalized)) return null;

		const version = (this.refreshVersions.get(normalized) || 0) + 1;
		this.refreshVersions.set(normalized, version);
		const file = this.app.vault.getAbstractFileByPath(normalized);
		let stats;

		if (!(file instanceof TFile)) {
			stats = this.errorStats(normalized, 'not-found', `未找到文件：${normalized}`);
		} else {
			try {
				const content = await this.app.vault.cachedRead(file);
				if (
					version !== this.refreshVersions.get(normalized) ||
					!this.isTracked(normalized)
				) {
					return null;
				}
				const parsed = analyzeTasks(content, this.settings.completedHeading);
				stats = {
					...parsed,
					path: normalized,
					noteName: getNoteName(normalized),
					updatedAt: Date.now(),
				};
			} catch (error) {
				if (version !== this.refreshVersions.get(normalized)) return null;
				stats = this.errorStats(
					normalized,
					'read-error',
					`读取失败：${error && error.message ? error.message : error}`
				);
			}
		}

		if (version !== this.refreshVersions.get(normalized) || !this.isTracked(normalized)) {
			return null;
		}

		this.statsByPath.set(normalized, stats);

		if (!options.deferRender) {
			if (this.settings.statusBarPath === normalized) this.renderStatusBar();
			this.syncViewBanners();
		}
		return stats;
	}

	async refreshAll(showNotice = false) {
		const paths = [...this.settings.trackedPaths];
		this.renderStatusBar();

		await Promise.all(paths.map((path) => this.refreshPath(path, { deferRender: true })));

		this.renderStatusBar();
		this.syncViewBanners();

		if (showNotice) {
			const selected = this.settings.statusBarPath;
			const stats = selected ? this.statsByPath.get(selected) : null;
			if (stats && !stats.error) {
				new Notice(this.summaryText(stats), 6000);
			} else if (paths.length === 0) {
				new Notice('尚未添加任务进度文档。');
			} else {
				new Notice(`已刷新 ${paths.length} 个文档。`);
			}
		}
	}

	async addTrackedPath(path, options = {}) {
		const normalized = cleanPath(path);
		if (!normalized) {
			new Notice('请输入相对 Vault 根的笔记路径。');
			return false;
		}
		if (!normalized.toLowerCase().endsWith('.md')) {
			new Notice('目前只支持 Markdown 笔记（.md）。');
			return false;
		}

		const file = this.app.vault.getAbstractFileByPath(normalized);
		if (!(file instanceof TFile)) {
			new Notice(`未找到笔记：${normalized}`);
			return false;
		}

		if (this.settings.trackedPaths.includes(normalized)) {
			if (options.setStatusBar) await this.setStatusBarPath(normalized);
			new Notice('该笔记已在任务进度文档列表中。');
			return false;
		}

		this.settings.trackedPaths.push(normalized);
		if (options.setStatusBar || !this.settings.statusBarPath) {
			this.settings.statusBarPath = normalized;
		}
		await this.saveSettings();
		await this.refreshPath(normalized);
		this.renderStatusBar();
		this.syncViewBanners();
		new Notice(`已加入任务进度文档：${normalized}`);
		return true;
	}

	async removeTrackedPath(path) {
		const normalized = cleanPath(path);
		this.settings.trackedPaths = this.settings.trackedPaths.filter(
			(tracked) => tracked !== normalized
		);
		this.statsByPath.delete(normalized);
		this.refreshVersions.delete(normalized);

		const timer = this.refreshTimers.get(normalized);
		if (timer) {
			window.clearTimeout(timer);
			this.refreshTimers.delete(normalized);
		}

		if (this.settings.statusBarPath === normalized) {
			this.settings.statusBarPath = this.settings.trackedPaths[0] || '';
		}

		await this.saveSettings();
		this.renderStatusBar();
		this.syncViewBanners();
		if (this.settings.statusBarPath) this.scheduleRefresh(this.settings.statusBarPath, 0);
		new Notice(`已从任务进度文档中移除：${normalized}`);
	}

	async setStatusBarPath(path) {
		const normalized = cleanPath(path);
		if (!normalized || !this.isTracked(normalized)) return;

		this.settings.statusBarPath = normalized;
		await this.saveSettings();
		this.renderStatusBar();
		if (!this.statsByPath.has(normalized)) this.refreshPath(normalized);
	}

	renderStatusBar() {
		if (!this.statusBarEl) return;
		const selectedPath = this.settings.statusBarPath;
		const stats = selectedPath ? this.statsByPath.get(selectedPath) : null;

		this.statusBarEl.empty();
		this.statusBarEl.toggleClass('tpc-disabled', !this.settings.showStatusBar);
		this.statusBarEl.setAttribute('role', 'button');
		this.statusBarEl.setAttribute('tabindex', '0');

		if (!selectedPath) {
			this.statusBarEl.createSpan({ text: '任务 · 未选择文档' });
			const tooltip = '尚未设置状态栏显示的文档。请到插件设置中添加文档并选择。';
			this.statusBarEl.setAttribute('aria-label', tooltip);
			this.statusBarEl.setAttribute('title', tooltip);
			return;
		}

		if (!stats) {
			this.statusBarEl.createSpan({
				cls: 'tpc-statusbar-loading',
				text: `任务 · ${getNoteName(selectedPath)} 统计中…`,
			});
			const tooltip = `${selectedPath}\n正在统计…`;
			this.statusBarEl.setAttribute('aria-label', tooltip);
			this.statusBarEl.setAttribute('title', tooltip);
			return;
		}

		if (stats.error) {
			const labels = {
				'not-found': '文件不存在',
				'read-error': '读取失败',
			};
			const tooltip = [
				selectedPath,
				stats.message || '任务进度统计失败',
				'点击尝试打开文档。',
			].join('\n');
			this.statusBarEl.createSpan({
				cls: 'tpc-statusbar-error',
				text: `任务 · ${labels[stats.error] || '统计失败'}`,
			});
			this.statusBarEl.setAttribute('aria-label', tooltip);
			this.statusBarEl.setAttribute('title', tooltip);
			return;
		}

		this.statusBarEl.createSpan({ cls: 'tpc-statusbar-label', text: '任务' });

		const openEl = this.statusBarEl.createSpan({
			cls: 'tpc-statusbar-seg tpc-statusbar-open',
		});
		openEl.createSpan({ cls: 'tpc-dot tpc-dot-open' });
		openEl.appendText(` 未完成 ${stats.open}`);

		this.statusBarEl.createSpan({ cls: 'tpc-statusbar-sep', text: '·' });

		const doneEl = this.statusBarEl.createSpan({
			cls: 'tpc-statusbar-seg tpc-statusbar-done',
		});
		doneEl.createSpan({ cls: 'tpc-dot tpc-dot-done' });
		doneEl.appendText(` 已完成 ${stats.done}`);

		this.statusBarEl.createSpan({
			cls: 'tpc-statusbar-percent',
			text: `${formatPercent(stats.percentDone)}%`,
		});

		const tooltip = this.tooltipText(stats);
		this.statusBarEl.setAttribute('aria-label', tooltip);
		this.statusBarEl.setAttribute('title', tooltip);
	}

	populateBanner(banner, stats, path) {
		if (!banner) return;
		const normalized = cleanPath(path);
		const noteName = (stats && stats.noteName) || getNoteName(normalized);
		banner.setAttribute('data-tpc-path', normalized);
		banner.classList.remove('tpc-banner-error');

		if (!stats) {
			const signature = `loading|${normalized}`;
			if (banner.dataset.tpcSignature === signature) return;
			banner.dataset.tpcSignature = signature;
			banner.empty();
			const main = banner.createDiv({ cls: 'tpc-banner-main' });
			const titleWrap = main.createDiv({ cls: 'tpc-banner-title-wrap' });
			titleWrap.createSpan({ cls: 'tpc-banner-title', text: '📋 任务进度' });
			titleWrap.createSpan({
				cls: 'tpc-banner-meta',
				text: `${noteName} · 正在统计…`,
			});
			return;
		}

		if (stats.error) {
			const signature = `error|${normalized}|${stats.message || ''}`;
			if (banner.dataset.tpcSignature === signature) return;
			banner.dataset.tpcSignature = signature;
			banner.classList.add('tpc-banner-error');
			banner.empty();
			const main = banner.createDiv({ cls: 'tpc-banner-main' });
			const titleWrap = main.createDiv({ cls: 'tpc-banner-title-wrap' });
			titleWrap.createSpan({ cls: 'tpc-banner-title', text: '📋 任务进度' });
			titleWrap.createSpan({
				cls: 'tpc-banner-meta',
				text: `${noteName} · 统计失败`,
			});
			banner.createDiv({
				cls: 'tpc-banner-warning',
				text: stats.message || '无法读取任务进度。',
			});
			return;
		}

		const signature = [
			normalized,
			stats.open,
			stats.done,
			stats.total,
			stats.percentDone,
			stats.dividerFound,
			stats.headingFound,
			this.settings.completedHeading,
		].join('|');
		if (banner.dataset.tpcSignature === signature) return;
		banner.dataset.tpcSignature = signature;
		banner.empty();

		const main = banner.createDiv({ cls: 'tpc-banner-main' });
		const titleWrap = main.createDiv({ cls: 'tpc-banner-title-wrap' });
		titleWrap.createSpan({ cls: 'tpc-banner-title', text: '📋 任务进度' });
		titleWrap.createSpan({
			cls: 'tpc-banner-meta',
			text: `${noteName} · 共 ${stats.total} 项`,
		});

		const pills = main.createDiv({ cls: 'tpc-banner-pills' });

		const openPill = pills.createSpan({ cls: 'tpc-pill tpc-pill-open' });
		openPill.createSpan({ cls: 'tpc-dot tpc-dot-open' });
		openPill.appendText(` 未完成 ${stats.open}`);

		const donePill = pills.createSpan({ cls: 'tpc-pill tpc-pill-done' });
		donePill.createSpan({ cls: 'tpc-dot tpc-dot-done' });
		donePill.appendText(` 已完成 ${stats.done}`);

		const progressRow = banner.createDiv({ cls: 'tpc-progress-row' });
		const progress = progressRow.createDiv({ cls: 'tpc-progress' });
		const fill = progress.createDiv({ cls: 'tpc-progress-fill' });
		fill.style.width = `${Math.max(0, Math.min(100, stats.percentDone))}%`;
		progressRow.createSpan({
			cls: 'tpc-progress-value',
			text: `完成度 ${formatPercent(stats.percentDone)}%`,
		});

		const warnings = [];
		if (!stats.dividerFound) {
			warnings.push('未找到正文分隔线 ---，已从正文开头统计');
		}
		if (!stats.headingFound) {
			warnings.push(
				`未找到标题 “${normalizeHeadingSetting(this.settings.completedHeading)}”，已按复选框状态统计`
			);
		}
		if (warnings.length > 0) {
			banner.createDiv({ cls: 'tpc-banner-warning', text: warnings.join('；') });
		}
	}

	syncViewBanners() {
		if (!this.isDesktop) {
			this.syncMobileBanner();
			return;
		}

		const tracked = new Set(this.settings.trackedPaths);
		const showBanners = this.settings.showNoteBanner;

		this.app.workspace.getLeavesOfType('markdown').forEach((leaf) => {
			const view = leaf.view;
			if (!view || !view.file || !view.containerEl) return;

			const containerEl = view.containerEl;
			const contentEl =
				Array.from(containerEl.children).find((child) =>
					child.classList.contains('view-content')
				) || null;
			const existingBanners = Array.from(containerEl.children).filter((child) =>
				child.classList.contains('tpc-view-banner')
			);
			let banner = existingBanners[0] || null;

			if (!showBanners || !tracked.has(cleanPath(view.file.path))) {
				existingBanners.forEach((candidate) => candidate.remove());
				return;
			}

			existingBanners.forEach((candidate) => {
				if (candidate !== banner) candidate.remove();
			});

			if (!banner) {
				banner = (containerEl.ownerDocument || document).createElement('div');
				banner.className = 'tpc-banner tpc-view-banner';
				banner.setAttribute('data-tpc-banner', 'true');
				if (contentEl) containerEl.insertBefore(banner, contentEl);
				else containerEl.appendChild(banner);
			}

			if (contentEl && banner.nextSibling !== contentEl) {
				containerEl.insertBefore(banner, contentEl);
			}
			const path = cleanPath(view.file.path);
			this.populateBanner(banner, this.statsByPath.get(path), path);
		});

		// 移除旧版阅读视图内嵌横幅，避免和新的顶部横幅重复。
		document.querySelectorAll('.tpc-banner[data-tpc-banner]').forEach((banner) => {
			if (!banner.classList.contains('tpc-view-banner')) banner.remove();
		});
	}

	registerMobileDrawerObserver() {
		if (this.isDesktop || typeof MutationObserver === 'undefined' || !document.body) return;

		const isDrawerNode = (node) =>
			node &&
			node.classList &&
			(node.classList.contains('workspace-drawer') ||
				node.classList.contains('workspace-drawer-backdrop'));

		const observer = new MutationObserver((mutations) => {
			let shouldSync = false;

			for (const mutation of mutations) {
				if (isDrawerNode(mutation.target)) {
					shouldSync = true;
					break;
				}

				if (mutation.type !== 'childList') continue;
				const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
				for (const node of nodes) {
					if (isDrawerNode(node)) {
						shouldSync = true;
						break;
					}
					if (
						node &&
						node.querySelector &&
						node.querySelector('.workspace-drawer-backdrop')
					) {
						shouldSync = true;
						break;
					}
				}
				if (shouldSync) break;
			}

			if (shouldSync) this.scheduleBannerSync(30);
		});
		observer.observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['class', 'style'],
		});
		this.register(() => observer.disconnect());
	}

	isMobileDrawerOpen() {
		const backdrop = document.querySelector('.workspace-drawer-backdrop');
		if (backdrop && this.isMobileElementVisible(backdrop)) return true;

		const drawers = document.querySelectorAll('.workspace-drawer');
		for (const drawer of drawers) {
			if (drawer.classList.contains('is-pinned')) continue;
			if (this.isMobileElementVisible(drawer)) return true;
		}
		return false;
	}

	isMobileElementVisible(element) {
		if (!element) return false;
		const style = window.getComputedStyle(element);
		if (
			!style ||
			style.display === 'none' ||
			style.visibility === 'hidden' ||
			Number(style.opacity) === 0
		) {
			return false;
		}
		const rect = element.getBoundingClientRect();
		return (
			rect.height > 0 &&
			rect.width > 0 &&
			rect.bottom > 0 &&
			rect.right > 0 &&
			rect.top < window.innerHeight &&
			rect.left < window.innerWidth
		);
	}

	getMobileBottomBarsTop() {
		let top = null;
		for (const selector of ['.mobile-toolbar', '.mobile-navbar']) {
			const element = document.querySelector(selector);
			if (!this.isMobileElementVisible(element)) continue;
			const rect = element.getBoundingClientRect();
			top = top === null ? rect.top : Math.min(top, rect.top);
		}
		return top;
	}

	applyMobileBannerPosition(banner) {
		const position = this.settings.mobileBannerPosition;
		if (!position) {
			banner.classList.remove('tpc-positioned');
			banner.style.left = '';
			banner.style.right = '';
			banner.style.top = 'auto';
			return;
		}

		const width = banner.offsetWidth || 0;
		const height = banner.offsetHeight || 0;
		const maxLeft = Math.max(4, window.innerWidth - width - 4);
		const maxTop = Math.max(4, window.innerHeight - height - 4);
		const left = Math.round(
			Math.min(maxLeft, Math.max(4, position.leftRatio * window.innerWidth))
		);
		const top = Math.round(
			Math.min(maxTop, Math.max(4, position.topRatio * window.innerHeight))
		);
		banner.style.left = `${left}px`;
		banner.style.top = `${top}px`;
		banner.style.right = 'auto';
		banner.style.bottom = 'auto';
		banner.classList.add('tpc-positioned');
	}

	ensureMobileDragHandle(banner) {
		if (banner.querySelector('.tpc-drag-handle')) return;

		const handle = (banner.ownerDocument || document).createElement('div');
		handle.className = 'tpc-drag-handle';
		handle.textContent = '⠿';
		handle.setAttribute('aria-label', '拖动任务进度横幅');
		handle.title = '拖动横幅';
		banner.prepend(handle);

		if (!banner.dataset.tpcDragBound) {
			banner.dataset.tpcDragBound = 'true';
			banner.addEventListener('pointerdown', (event) =>
				this.beginMobileBannerDrag(event, banner)
			);
		}
	}

	beginMobileBannerDrag(event, banner) {
		const handle =
			event.target && event.target.closest
				? event.target.closest('.tpc-drag-handle')
				: null;
		if (!handle) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;

		event.preventDefault();
		const rect = banner.getBoundingClientRect();
		const startX = event.clientX;
		const startY = event.clientY;
		const startLeft = rect.left;
		const startTop = rect.top;
		const pointerId = event.pointerId;
		let latestLeft = startLeft;
		let latestTop = startTop;

		banner.classList.add('tpc-dragging', 'tpc-positioned');
		banner.style.left = `${startLeft}px`;
		banner.style.top = `${startTop}px`;
		banner.style.right = 'auto';
		banner.style.bottom = 'auto';

		try {
			handle.setPointerCapture(pointerId);
		} catch (error) {
			/* ignore */
		}

		const onMove = (moveEvent) => {
			if (moveEvent.pointerId !== pointerId) return;
			moveEvent.preventDefault();
			const left = startLeft + moveEvent.clientX - startX;
			const top = startTop + moveEvent.clientY - startY;
			const maxLeft = Math.max(4, window.innerWidth - banner.offsetWidth - 4);
			const maxTop = Math.max(4, window.innerHeight - banner.offsetHeight - 4);
			latestLeft = Math.min(maxLeft, Math.max(4, left));
			latestTop = Math.min(maxTop, Math.max(4, top));
			banner.style.left = `${latestLeft}px`;
			banner.style.top = `${latestTop}px`;
		};

		const onEnd = (endEvent) => {
			if (endEvent.pointerId !== pointerId) return;
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onEnd);
			handle.removeEventListener('pointercancel', onEnd);
			banner.classList.remove('tpc-dragging');
			try {
				handle.releasePointerCapture(pointerId);
			} catch (error) {
				/* ignore */
			}

			this.settings.mobileBannerPosition = {
				leftRatio: latestLeft / Math.max(1, window.innerWidth),
				topRatio: latestTop / Math.max(1, window.innerHeight),
			};
			this.saveSettings();
		};

		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onEnd);
		handle.addEventListener('pointercancel', onEnd);
	}

	syncMobileBanner() {
		// 移动端只使用一个可拖动横幅，避免多个视图叠加。
		document.querySelectorAll('.tpc-view-banner').forEach((banner) => banner.remove());
		document.querySelectorAll('.tpc-banner[data-tpc-banner]').forEach((banner) => {
			if (!banner.classList.contains('tpc-mobile-banner')) banner.remove();
		});

		let view = null;
		try {
			view = this.app.workspace.getActiveViewOfType(MarkdownView);
		} catch (error) {
			view = null;
		}

		// 某些移动端布局下 getActiveViewOfType 可能返回 null，用当前文件兜底。
		if (!view) {
			const activeFile = this.app.workspace.getActiveFile();
			if (activeFile) {
				const activePath = cleanPath(activeFile.path);
				const leaf = this.app.workspace
					.getLeavesOfType('markdown')
					.find(
						(candidate) =>
							candidate.view &&
							candidate.view.file &&
							cleanPath(candidate.view.file.path) === activePath
					);
				if (leaf) view = leaf.view;
			}
		}

		const path = view && view.file ? cleanPath(view.file.path) : '';
		let banner = document.querySelector('.tpc-mobile-banner');

		if (!this.settings.showNoteBanner || !path || !this.isTracked(path)) {
			if (banner) banner.remove();
			return;
		}

		// 文件列表/侧边栏抽屉打开时隐藏横幅，避免覆盖文档列表。
		if (this.isMobileDrawerOpen()) {
			if (banner) banner.style.display = 'none';
			return;
		}
		if (banner) banner.style.display = '';

		const host = document.querySelector('.app-container') || document.body;
		if (!banner) {
			banner = (host.ownerDocument || document).createElement('div');
			banner.className = 'tpc-banner tpc-mobile-banner';
			banner.setAttribute('data-tpc-banner', 'true');
			host.appendChild(banner);
		}
		if (banner.parentElement !== host) host.appendChild(banner);

		document.querySelectorAll('.tpc-mobile-banner').forEach((candidate) => {
			if (candidate !== banner) candidate.remove();
		});

		this.populateBanner(banner, this.statsByPath.get(path), path);
		this.ensureMobileDragHandle(banner);

		if (!this.settings.mobileBannerPosition) {
			const top = this.getMobileBottomBarsTop();
			if (top === null) {
				banner.style.bottom = '';
			} else {
				banner.style.bottom = `${Math.max(8, window.innerHeight - top + 8)}px`;
			}
		}
		this.applyMobileBannerPosition(banner);
	}

	async resetMobileBannerPosition() {
		this.settings.mobileBannerPosition = null;
		await this.saveSettings();
		this.syncMobileBanner();
	}

	applyDisplaySettings() {
		if (this.statusBarEl) {
			this.statusBarEl.toggleClass('tpc-disabled', !this.settings.showStatusBar);
		}

		if (!this.settings.showNoteBanner) {
			document
				.querySelectorAll('.tpc-banner[data-tpc-banner]')
				.forEach((banner) => banner.remove());
		} else {
			this.syncViewBanners();
		}
	}

	tooltipText(stats) {
		const lines = [
			stats.noteName || getNoteName(stats.path),
			`未完成：${stats.open}`,
			`已完成：${stats.done}`,
			`总计：${stats.total}`,
			`完成度：${formatPercent(stats.percentDone)}%`,
			`路径：${stats.path}`,
		];

		if (!stats.dividerFound) {
			lines.push('提示：未找到分隔线 ---，已从正文开头统计。');
		}
		if (!stats.headingFound) {
			lines.push(
				`提示：未找到标题 “${normalizeHeadingSetting(this.settings.completedHeading)}”，已按复选框状态统计。`
			);
		}
		lines.push('点击打开此笔记。');
		return lines.join('\n');
	}

	summaryText(stats) {
		return [
			`${stats.noteName || getNoteName(stats.path)} · 任务进度`,
			`未完成：${stats.open}　已完成：${stats.done}`,
			`完成度：${formatPercent(stats.percentDone)}%（共 ${stats.total} 项）`,
		].join('\n');
	}

	showSummary() {
		const selected = this.settings.statusBarPath;
		if (!selected) {
			new Notice('尚未设置状态栏显示的文档。');
			return;
		}

		const stats = this.statsByPath.get(selected);
		if (!stats) {
			new Notice('统计尚未完成，请稍后再试。');
			return;
		}
		if (stats.error) {
			new Notice(stats.message || '任务进度统计失败。');
			return;
		}
		new Notice(this.summaryText(stats), 6000);
	}

	async openStatusBarNote() {
		const selected = this.settings.statusBarPath;
		if (!selected) {
			new Notice('请先在插件设置中选择状态栏显示的文档。');
			return;
		}

		const file = this.app.vault.getAbstractFileByPath(selected);
		if (!(file instanceof TFile)) {
			new Notice(`未找到文件：${selected}`);
			return;
		}

		const leaf = this.app.workspace.getLeaf(false);
		await leaf.openFile(file);
	}
}

class TaskProgressCounterSettingTab extends PluginSettingTab {
	constructor(app, plugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display() {
		const { containerEl } = this;
		containerEl.empty();

		containerEl.createEl('h2', { text: 'Task Progress Counter 设置' });
		containerEl.createEl('p', {
			cls: 'setting-item-description',
			text: '所有加入下方列表的笔记都会在页面顶部显示任务进度。状态栏只显示“状态栏显示文档”中选中的那一篇，避免多个文档的进度互相冲突。插件只读取笔记，不会修改正文。',
		});

		containerEl.createEl('h3', { text: '应用文档' });
		containerEl.createEl('p', {
			cls: 'setting-item-description',
			text: '文档需要包含复选框列表，并使用“已完成标题”来区分未完成和已完成区间。',
		});

		if (this.plugin.settings.trackedPaths.length === 0) {
			containerEl.createEl('p', {
				cls: 'setting-item-description',
				text: '尚未添加任何文档。',
			});
		}

		this.plugin.settings.trackedPaths.forEach((path) => {
			const isStatusBarPath = this.plugin.settings.statusBarPath === path;
			new Setting(containerEl)
				.setName(`${getNoteName(path)}${isStatusBarPath ? '（状态栏）' : ''}`)
				.setDesc(path)
				.addExtraButton((button) => {
					button
						.setIcon('pin')
						.setTooltip(isStatusBarPath ? '当前状态栏文档' : '设为状态栏显示文档')
						.setDisabled(isStatusBarPath)
						.onClick(async () => {
							await this.plugin.setStatusBarPath(path);
							this.display();
						});
				})
				.addExtraButton((button) => {
					button
						.setIcon('trash-2')
						.setTooltip('从应用文档中移除')
						.onClick(async () => {
							await this.plugin.removeTrackedPath(path);
							this.display();
						});
				});
		});

		new Setting(containerEl)
			.setName('添加当前笔记')
			.setDesc('把当前正在查看的笔记加入应用文档列表。')
			.addButton((button) =>
				button.setButtonText('添加当前笔记').onClick(async () => {
					const file = this.app.workspace.getActiveFile();
					if (!file) {
						new Notice('当前没有打开的笔记。');
						return;
					}
					const added = await this.plugin.addTrackedPath(file.path);
					if (added) this.display();
				})
			);

		let pendingPath = '';
		new Setting(containerEl)
			.setName('按路径添加')
			.setDesc('输入相对 Vault 根目录的笔记路径。')
			.addText((text) =>
				text
					.setPlaceholder('folder/note.md')
					.onChange((value) => {
						pendingPath = value;
					})
			)
			.addButton((button) =>
				button.setButtonText('添加').onClick(async () => {
					const added = await this.plugin.addTrackedPath(pendingPath);
					if (added) this.display();
				})
			);

		if (this.plugin.isDesktop) {
			containerEl.createEl('h3', { text: '状态栏' });

			new Setting(containerEl)
				.setName('状态栏显示的文档')
				.setDesc('状态栏只显示这里选中的文档进度；所有应用文档仍会在各自页面顶部显示。')
				.addDropdown((dropdown) => {
					if (this.plugin.settings.trackedPaths.length === 0) {
						dropdown.addOption('', '（尚未添加文档）');
					} else {
						this.plugin.settings.trackedPaths.forEach((path) => {
							dropdown.addOption(path, `${getNoteName(path)} — ${path}`);
						});
					}
					dropdown.setValue(this.plugin.settings.statusBarPath || '');
					dropdown.onChange(async (value) => {
						await this.plugin.setStatusBarPath(value);
						this.display();
					});
				});

			new Setting(containerEl)
				.setName('显示在状态栏')
				.setDesc('在 Obsidian 桌面端底部状态栏显示所选文档的进度。')
				.addToggle((toggle) =>
					toggle.setValue(this.plugin.settings.showStatusBar).onChange(async (value) => {
						this.plugin.settings.showStatusBar = value;
						await this.plugin.saveSettings();
						this.plugin.applyDisplaySettings();
						this.plugin.renderStatusBar();
					})
				);
		} else {
			containerEl.createEl('h3', { text: '状态栏' });
			containerEl.createEl('p', {
				cls: 'setting-item-description',
				text: '移动端 Obsidian 没有桌面端底部状态栏。这里无需设置，所有应用文档的进度会显示在笔记顶部横幅中。',
			});
		}

		containerEl.createEl('h3', { text: '任务进度横幅' });

		new Setting(containerEl)
			.setName('显示任务进度横幅')
			.setDesc('桌面端显示在笔记顶部；移动端默认显示在底部栏上方，可拖动横幅左侧的 ⠿ 把手调整位置。')
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.showNoteBanner).onChange(async (value) => {
					this.plugin.settings.showNoteBanner = value;
					await this.plugin.saveSettings();
					this.plugin.applyDisplaySettings();
					this.plugin.scheduleBannerSync(0);
				})
			);

		if (!this.plugin.isDesktop) {
			new Setting(containerEl)
				.setName('移动端横幅位置')
				.setDesc('横幅左侧的 ⠿ 把手可以拖动。这里可以把位置恢复到默认的底部工具栏上方。')
				.addButton((button) =>
					button.setButtonText('重置位置').onClick(async () => {
						await this.plugin.resetMobileBannerPosition();
						this.display();
					})
				);
		}

		new Setting(containerEl)
			.setName('已完成标题')
			.setDesc('该标题之后的复选框条目会计入“已完成”。所有应用文档共用此规则。')
			.addText((text) =>
				text
					.setPlaceholder('## ✔️ 已完成')
					.setValue(this.plugin.settings.completedHeading)
					.onChange(async (value) => {
						this.plugin.settings.completedHeading =
							String(value || '').trim() || DEFAULT_SETTINGS.completedHeading;
						await this.plugin.saveSettings();
						this.plugin.scheduleRefresh('*', 350);
					})
			);

		const actions = new Setting(containerEl)
			.setName('操作')
			.setDesc('立即重新统计所有文档，或打开状态栏文档。');

		actions.addButton((button) =>
			button.setButtonText('立即刷新').onClick(() => this.plugin.refreshAll(true))
		);
		actions.addButton((button) =>
			button.setButtonText('打开状态栏文档').onClick(() => this.plugin.openStatusBarNote())
		);
	}
}

TaskProgressCounterPlugin._internals = {
	analyzeTasks,
	buildSettings,
	cleanPath,
	extractHeadingText,
	getNoteName,
	normalizeHeadingSetting,
};

module.exports = TaskProgressCounterPlugin;
