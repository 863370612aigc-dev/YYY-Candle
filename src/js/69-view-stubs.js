/* ============================================================
   视图占位符
   ------------------------------------------------------------
   后续阶段的真实实现放在编号更大的文件里（70+），
   同名函数声明会覆盖这里的占位版本。
   ============================================================ */

function stubView(titleKey) {
  return `<div class="view">
    <section>
      ${secHead(t(titleKey))}
      <div class="card"><div class="empty">
        <b>${esc(t(titleKey))}</b>
        <span>${State.lang === 'zh' ? '该模块正在建设中' : 'This module is under construction'}</span>
      </div></div>
    </section>
  </div>`;
}

function viewDashboard() { return stubView('nav.dashboard'); }
function viewValuation() { return stubView('nav.valuation'); }
function viewTechnical() { return stubView('nav.technical'); }
function viewQuality()   { return stubView('nav.quality'); }
function viewScorecard() { return stubView('nav.scorecard'); }
function viewManage()    { return stubView('nav.manage'); }
