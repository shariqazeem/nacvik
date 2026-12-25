'use client'

import { useColumn, type StepName } from '@/components/app/column'
import { useHx } from '@/components/app/state'
import { Btn, Col, Do, Main, Page, Row, Rows, Side } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'

const STEPS: StepName[] = ['read', 'deposit', 'withdraw', 'approve', 'key', 'limits', 'moves', 'fees', 'connect']

/** Every step as a row that opens it, the way Account does. */
export function MoneyLab() {
  const { v } = useHx()
  const { at, show, shut } = useColumn()
  return (
    <Page flow>
      <Col>
        <div className="stay">
          <h1 className="num">{v.real.account ? usd(v.real.account.equity) : '…'}</h1>
        </div>
        <Rows large>
          {STEPS.map(s => (
            <Row key={s} words={s} on={at === s} onPress={() => (at === s ? shut() : show(s))} data-row={s} />
          ))}
        </Rows>
      </Col>
      <Side>
        <Do>
          <Main>
            <Btn onPress={() => show('deposit')}>Add USDC</Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}
