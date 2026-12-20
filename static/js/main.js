/* Smart Transfer Certificate Generator JavaScript */

document.addEventListener('DOMContentLoaded', function () {
  // Tooltip Initialization if Bootstrap present
  if (typeof bootstrap !== 'undefined') {
    const tooltipTriggerList = [].slice.call(document.querySelectorAll('[data-bs-toggle="tooltip"]'));
    tooltipTriggerList.map(function (tooltipTriggerEl) {
      return new bootstrap.Tooltip(tooltipTriggerEl);
    });
  }

  // Sidebar Toggle for Mobile
  const sidebarToggleBtn = document.getElementById('sidebarToggle');
  const sidebar = document.getElementById('sidebar');
  if (sidebarToggleBtn && sidebar) {
    sidebarToggleBtn.addEventListener('click', function () {
      sidebar.classList.toggle('active');
    });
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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_id: studentId })
      })
      .then(res => res.json())
      .then(data => {
        aiValidationBox.style.display = 'block';
        const errList = document.getElementById('aiErrorsList');
        const warnList = document.getElementById('aiWarningsList');
        const statusBadge = document.getElementById('aiStatusBadge');

        errList.innerHTML = '';
        warnList.innerHTML = '';

        if (data.valid) {
          statusBadge.className = 'badge-custom badge-success';
          statusBadge.innerHTML = '<i class="fas fa-check-circle"></i> AI Validation Passed';
        } else {
          statusBadge.className = 'badge-custom badge-danger';
          statusBadge.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Validation Issues Found';
        }

        if (data.errors && data.errors.length > 0) {
          data.errors.forEach(err => {
            const li = document.createElement('li');
            li.className = 'text-danger font-semibold mb-1';
            li.innerHTML = `<i class="fas fa-times-circle me-1"></i> ${err}`;
            errList.appendChild(li);
          });
        }

        if (data.warnings && data.warnings.length > 0) {
          data.warnings.forEach(warn => {
            const li = document.createElement('li');
            li.className = 'text-warning font-semibold mb-1';
            li.innerHTML = `<i class="fas fa-exclamation-circle me-1"></i> ${warn}`;
            warnList.appendChild(li);
          });
        }
      })
      .catch(err => console.error('AI Validation error:', err));
    }

    // Run on load if a student is pre-selected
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
    studentCbs.forEach(cb => {
      if (cb.checked) count++;
    });
    if (selectedCountSpan) selectedCountSpan.textContent = count;
    const selectedDeleteCountSpan = document.getElementById('selectedDeleteCount');
    if (selectedDeleteCountSpan) selectedDeleteCountSpan.textContent = count;

    if (bulkSubmitBtn) {
      bulkSubmitBtn.disabled = (count === 0);
    }
    const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
    if (bulkDeleteBtn) {
      bulkDeleteBtn.disabled = (count === 0);
    }
  }

  if (selectAllCb) {
    selectAllCb.addEventListener('change', function () {
      studentCbs.forEach(cb => {
        cb.checked = selectAllCb.checked;
      });
      updateBulkBtnState();
    });
  }

  studentCbs.forEach(cb => {
    cb.addEventListener('change', updateBulkBtnState);
  });
});
