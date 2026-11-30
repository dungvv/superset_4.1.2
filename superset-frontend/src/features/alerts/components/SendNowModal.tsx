/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { useEffect, useState } from 'react';
import { styled } from '@apache-superset/core/theme';
import { t } from '@apache-superset/core/translation';
import { SupersetClient } from '@superset-ui/core';
import { Modal } from '@superset-ui/core/components';
import { AlertObject } from '../types';

export type SendNowItemPayload = {
  id: number;
};

// No date and no column: the report runs now exactly as its schedule would
export type SendNowPayload = {
  items: SendNowItemPayload[];
};

interface SendNowModalProps {
  show: boolean;
  reports: AlertObject[];
  onHide: () => void;
  onSend: (payload: SendNowPayload) => void;
}

const StyledForm = styled.div`
  ${({ theme }) => `
    .intro {
      margin-bottom: ${theme.sizeUnit * 4}px;
      color: ${theme.colorText};
    }

    .reports-table {
      border: 1px solid ${theme.colorBorder};
      border-radius: ${theme.sizeUnit}px;
      overflow: hidden;
    }

    .reports-header,
    .report-row {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.6fr) minmax(0, 1.2fr);
      column-gap: ${theme.sizeUnit * 3}px;
      align-items: center;
      padding: ${theme.sizeUnit * 2}px ${theme.sizeUnit * 3}px;
    }

    .reports-header {
      background: ${theme.colorFillAlter};
      border-bottom: 1px solid ${theme.colorBorder};
      font-size: ${theme.fontSizeSM}px;
      font-weight: ${theme.fontWeightStrong};
      color: ${theme.colorTextSecondary};
      text-transform: uppercase;
    }

    .reports-body {
      max-height: ${theme.sizeUnit * 80}px;
      overflow-y: auto;
    }

    .report-row + .report-row {
      border-top: 1px solid ${theme.colorBorder};
    }

    .report-name {
      font-weight: ${theme.fontWeightStrong};
      word-break: break-word;
    }

    .muted {
      color: ${theme.colorTextSecondary};
      word-break: break-word;
    }

    .helper {
      margin-top: ${theme.sizeUnit * 3}px;
      font-size: ${theme.fontSizeSM}px;
      color: ${theme.colorTextSecondary};
    }

  `}
`;

type TabNode = { value: string; title: string; children?: TabNode[] };

// Innermost tabs only, labelled with their path (same as the report form)
const flattenTabs = (
  nodes: TabNode[],
  parentLabel = '',
): { value: string; label: string }[] =>
  nodes.flatMap(node => {
    const label = parentLabel ? `${parentLabel} › ${node.title}` : node.title;
    return node.children?.length
      ? flattenTabs(node.children, label)
      : [{ value: node.value, label }];
  });

const getDashboardId = (report: AlertObject): number | undefined => {
  const id =
    report.dashboard_id ?? report.dashboard?.id ?? report.dashboard?.value;
  return id ? Number(id) : undefined;
};

const getPickedTabs = (report: AlertObject): string[] => {
  let { extra } = report;
  if (typeof extra === 'string') {
    try {
      extra = JSON.parse(extra);
    } catch {
      extra = {};
    }
  }
  return Array.isArray(extra?.dashboard_tabs) ? extra.dashboard_tabs : [];
};

const sourceName = (report: AlertObject): string =>
  (report.dashboard as any)?.dashboard_title ||
  (report.chart as any)?.slice_name ||
  report.dashboard?.label ||
  report.chart?.label ||
  '';

const sourceLabel = (report: AlertObject): string => {
  if (getDashboardId(report)) {
    return t('Dashboard');
  }
  if (report.chart_id || report.chart?.value || report.chart?.id) {
    return t('Chart');
  }
  return t('Unknown');
};

const recipientTargets = (report: AlertObject): string => {
  const targets = (report.recipients || [])
    .map(recipient => {
      let config: any = recipient.recipient_config_json;
      if (typeof config === 'string') {
        try {
          config = JSON.parse(config);
        } catch {
          config = {};
        }
      }
      return config?.target;
    })
    .filter(Boolean);
  return targets.length ? targets.join(', ') : '-';
};

function SendNowModal({ show, reports, onHide, onSend }: SendNowModalProps) {
  // dashboard id -> label of every tab id, loaded when the modal opens
  const [tabLabels, setTabLabels] = useState<
    Record<number, Record<string, string>>
  >({});

  useEffect(() => {
    if (!show) {
      return undefined;
    }
    const ids = Array.from(
      new Set(
        reports
          .map(getDashboardId)
          .filter((id): id is number => id !== undefined),
      ),
    );
    let cancelled = false;
    ids.forEach(id => {
      SupersetClient.get({ endpoint: `/api/v1/dashboard/${id}/tabs` })
        .then(({ json }) => {
          if (cancelled) return;
          const labels: Record<string, string> = {};
          flattenTabs(json?.result?.tab_tree || []).forEach(tab => {
            labels[tab.value] = tab.label;
          });
          setTabLabels(prev => ({ ...prev, [id]: labels }));
        })
        .catch(() => {});
    });
    return () => {
      cancelled = true;
    };
  }, [show, reports]);

  const tabsText = (report: AlertObject): string => {
    const dashboardId = getDashboardId(report);
    if (!dashboardId) {
      return '';
    }
    const picked = getPickedTabs(report);
    const labels = tabLabels[dashboardId] || {};
    if (!picked.length) {
      // Nothing to show for a dashboard without tabs (or with a single one)
      return Object.keys(labels).length > 1 ? t('All tabs') : '';
    }
    return picked
      .map(tab => labels[tab])
      .filter(Boolean)
      .join(', ');
  };

  const handleSend = () => {
    if (!reports.length) {
      return;
    }
    onSend({ items: reports.map(report => ({ id: report.id })) });
  };

  return (
    <Modal
      show={show}
      onHide={onHide}
      title={t('Send now')}
      primaryButtonName={t('Send')}
      primaryButtonStyle="primary"
      onHandledPrimaryAction={handleSend}
      disablePrimaryButton={!reports.length}
      width="720px"
      destroyOnHidden
    >
      <StyledForm>
        <div className="intro">
          {t(
            'The report runs now exactly as it does on its schedule (same saved ' +
              'filters, content and recipients). Alerts are sent only when ' +
              'their condition is met.',
          )}
        </div>
        <div className="reports-table" data-test="send-now-reports">
          <div className="reports-header">
            <div>{t('Report')}</div>
            <div>{t('Content')}</div>
            <div>{t('Recipients')}</div>
          </div>
          <div className="reports-body">
            {reports.map(report => (
              <div className="report-row" key={report.id}>
                <div className="report-name">{report.name}</div>
                <div className="muted">
                  <div>
                    {sourceLabel(report)}
                    {sourceName(report) ? `: ${sourceName(report)}` : ''}
                  </div>
                  {tabsText(report) && (
                    <div>
                      {t('Tabs')}: {tabsText(report)}
                    </div>
                  )}
                </div>
                <div className="muted">{recipientTargets(report)}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="helper">
          {t(
            'Any number of reports can be selected: they are queued in small ' +
              'groups, a few seconds apart, to avoid overloading the system.',
          )}
        </div>
      </StyledForm>
    </Modal>
  );
}

export default SendNowModal;
