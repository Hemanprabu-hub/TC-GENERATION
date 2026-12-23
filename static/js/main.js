/* Smart Transfer Certificate Generator JavaScript */

document.addEventListener('DOMContentLoaded', function () {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute('content') || '' : '';

  // Safe confirmation dialogs for forms and buttons (avoids inline JS string injection)
  document.addEventListener('submit', function (e) {
    const form = e.target;
    if (form && form.dataset && form.dataset.confirm) {
      if (!window.confirm(form.dataset.confirm)) {
        e.preventDefault();
        return;
      }
    }
    // Loading state for upload / generation forms
    const submitBtn = form && form.querySelector ? form.querySelector('button[type="submit"]') : null;
    if (submitBtn && form.getAttribute && (form.getAttribute('action') || '').startsWith('/import')) {
      submitBtn.disabled = true;
      submitBtn.dataset.originalText = submitBtn.textContent;
      submitBtn.textContent = 'Processing...';
    }
  });

  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('button[data-confirm]') : null;
    if (btn && btn.dataset && btn.dataset.confirm) {
      if (!window.confirm(btn.dataset.confirm)) {
        e.preventDefault();
      }
    }
  });

  // Tooltip Initialization if Bootstrap present
  if (typeof bootstrap !== 'undefined') {
    const tooltipTriggerList = [].slice.call(document.querySelectorAll('[data-bs-toggle="tooltip"]'));
    tooltipTriggerList.map(function (tooltipTriggerEl) {
      return new bootstrap.Tooltip(tooltipTriggerEl);
    });
  }

  // Sidebar Toggle for Mobile
  const sidebarToggleBtn = document.getElementById('sidebarToggle');
  const sidebarCloseBtn = document.getElementById('sidebarClose');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');
  const sidebar = document.getElementById('sidebar');
  function closeSidebar() {
    if (sidebar) sidebar.classList.remove('active');
    if (sidebarBackdrop) sidebarBackdrop.classList.remove('active');
  }
  if (sidebarToggleBtn && sidebar) {
    sidebarToggleBtn.addEventListener('click', function () {
      const opening = !sidebar.classList.contains('active');
      sidebar.classList.toggle('active', opening);
      if (sidebarBackdrop) sidebarBackdrop.classList.toggle('active', opening);
    });
  }
  if (sidebarCloseBtn) sidebarCloseBtn.addEventListener('click', closeSidebar);
  if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeSidebar);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeSidebar();
  });

  function appendStatusItem(listEl, className, iconClass, message) {
    const li = document.createElement('li');
    li.className = className;
    const icon = document.createElement('i');
    icon.className = iconClass;
    li.appendChild(icon);
    li.appendChild(document.createTextNode(' ' + String(message || '')));
    listEl.appendChild(li);
  }

  // AI Validation Trigger on TC Generation Form
  const studentSelect = document.getElementById('student_id_select');
  const aiValidationBox = document.getElementById('aiValidationBox');

  if (studentSelect && aiValidationBox) {
    function performValidation(studentId) {
      if (!studentId) {
        aiValidationBox.style.display = 'none';
        return;
      }

      fetch('/api/validate-student', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({ student_id: studentId }),
      })
        .then(function (res) {
          if (!res.ok) throw new Error('Validation request failed (' + res.status + ')');
          return res.json();
        })
        .then(function (data) {
          aiValidationBox.style.display = 'block';
          const errList = document.getElementById('aiErrorsList');
          const warnList = document.getElementById('aiWarningsList');
          const statusBadge = document.getElementById('aiStatusBadge');

          errList.textContent = '';
          warnList.textContent = '';
          statusBadge.textContent = '';

          const badgeIcon = document.createElement('i');
          if (data.valid) {
            statusBadge.className = 'badge-custom badge-success';
            badgeIcon.className = 'fas fa-check-circle';
            statusBadge.appendChild(badgeIcon);
            statusBadge.appendChild(document.createTextNode(' Validation Passed'));
          } else {
            statusBadge.className = 'badge-custom badge-danger';
            badgeIcon.className = 'fas fa-exclamation-triangle';
            statusBadge.appendChild(badgeIcon);
            statusBadge.appendChild(document.createTextNode(' Validation Issues Found'));
          }

          if (Array.isArray(data.errors)) {
            data.errors.forEach(function (err) {
              appendStatusItem(errList, 'text-danger fw-semibold mb-1', 'fas fa-times-circle me-1', err);
            });
          }

          if (Array.isArray(data.warnings)) {
            data.warnings.forEach(function (warn) {
              appendStatusItem(warnList, 'text-warning fw-semibold mb-1', 'fas fa-exclamation-circle me-1', warn);
            });
          }
        })
        .catch(function (err) {
          console.error('Validation error:', err);
        });
    }

    if (studentSelect.value) {
      performValidation(studentSelect.value);
    }

    studentSelect.addEventListener('change', function () {
      performValidation(this.value);
    });
  }

  // Live Select All / Deselect All Checkboxes for Bulk Action
  const selectAllCb = document.getElementById('selectAllStudents');
  const studentCbs = document.querySelectorAll('.student-checkbox');
  const bulkSubmitBtn = document.getElementById('bulkGenerateBtn');
  const selectedCountSpan = document.getElementById('selectedCount');

  function updateBulkBtnState() {
    let count = 0;
    studentCbs.forEach(function (cb) {
      if (cb.checked) count++;
    });
    if (selectedCountSpan) selectedCountSpan.textContent = count;
    const selectedDeleteCountSpan = document.getElementById('selectedDeleteCount');
    if (selectedDeleteCountSpan) selectedDeleteCountSpan.textContent = count;

    if (bulkSubmitBtn) {
      bulkSubmitBtn.disabled = count === 0;
    }
    const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
    if (bulkDeleteBtn) {
      bulkDeleteBtn.disabled = count === 0;
    }
  }

  if (selectAllCb) {
    selectAllCb.addEventListener('change', function () {
      studentCbs.forEach(function (cb) {
        cb.checked = selectAllCb.checked;
      });
      updateBulkBtnState();
    });
  }

  studentCbs.forEach(function (cb) {
    cb.addEventListener('change', updateBulkBtnState);
  });
});
