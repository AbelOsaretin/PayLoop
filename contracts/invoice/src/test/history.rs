use super::{create_token, measure_budget, Fixture};
use crate::{InvoiceContract, InvoiceContractClient};
use soroban_sdk::{testutils::Address as _, Address, Env, String};

#[test]
fn history_lists_freelancer_invoices_in_order() {
    let s = Fixture::new();

    for i in 0..3 {
        s.create_default_invoice(1_000_000i128 * (i + 1));
    }

    let history = s.contract.get_invoice_history(&s.freelancer);
    assert_eq!(history.len(), 3);
    assert_eq!(history.get(0).unwrap().id, 1);
    assert_eq!(history.get(2).unwrap().id, 3);
    assert_eq!(history.get(2).unwrap().amount, 3_000_000i128);
}

#[test]
fn history_for_unknown_freelancer_is_empty() {
    let s = Fixture::new();
    s.create_default_invoice(1_000_000);
    let stranger = Address::generate(&s.env);
    let history = s.contract.get_invoice_history(&stranger);
    assert_eq!(history.len(), 0);
}

#[test]
fn invoice_count_returns_invoice_total() {
    let s = Fixture::new();

    // After construction, no invoices exist yet.
    let count = s.contract.invoice_count();
    assert_eq!(count, 0);

    s.create_default_invoice(1_000_000);
    let count = s.contract.invoice_count();
    assert_eq!(count, 1);

    s.create_default_invoice(2_000_000);
    let count = s.contract.invoice_count();
    assert_eq!(count, 2);
}

#[test]
fn get_invoice_range_respects_bounds() {
    let s = Fixture::new();

    // Create 5 invoices for the freelancer.
    for i in 1..=5 {
        s.create_default_invoice(1_000_000i128 * i);
    }

    // Get first 2 invoices (start=0, len=2).
    let range = s.contract.get_invoice_range(&s.freelancer, &0, &2);
    assert_eq!(range.len(), 2);
    assert_eq!(range.get(0).unwrap().id, 1);
    assert_eq!(range.get(1).unwrap().id, 2);

    // Get next 2 invoices (start=2, len=2).
    let range = s.contract.get_invoice_range(&s.freelancer, &2, &2);
    assert_eq!(range.len(), 2);
    assert_eq!(range.get(0).unwrap().id, 3);
    assert_eq!(range.get(1).unwrap().id, 4);

    // Get from start=4, len=2 (only 1 invoice left).
    let range = s.contract.get_invoice_range(&s.freelancer, &4, &2);
    assert_eq!(range.len(), 1);
    assert_eq!(range.get(0).unwrap().id, 5);

    // Get from start beyond end (empty).
    let range = s.contract.get_invoice_range(&s.freelancer, &5, &2);
    assert_eq!(range.len(), 0);
}

#[test]
fn get_invoice_range_for_unknown_freelancer_is_empty() {
    let s = Fixture::new();
    let stranger = Address::generate(&s.env);

    s.create_default_invoice(1_000_000);

    // Stranger has no invoices.
    let range = s.contract.get_invoice_range(&stranger, &0, &10);
    assert_eq!(range.len(), 0);
}

#[test]
fn get_invoice_range_handles_extreme_inputs_without_trapping() {
    let s = Fixture::new();

    // Create 3 invoices for the freelancer.
    for i in 1..=3 {
        s.create_default_invoice(1_000_000i128 * i);
    }

    // len = 0 returns an empty page.
    let range = s.contract.get_invoice_range(&s.freelancer, &0, &0);
    assert_eq!(range.len(), 0);

    // start past the end returns an empty page.
    let range = s.contract.get_invoice_range(&s.freelancer, &4, &2);
    assert_eq!(range.len(), 0);

    // start = u32::MAX returns an empty page instead of trapping.
    let range = s.contract.get_invoice_range(&s.freelancer, &u32::MAX, &2);
    assert_eq!(range.len(), 0);

    // A very large len is capped and returns all 3 invoices.
    let range = s.contract.get_invoice_range(&s.freelancer, &0, &u32::MAX);
    assert_eq!(range.len(), 3);
    assert_eq!(range.get(0).unwrap().id, 1);
    assert_eq!(range.get(2).unwrap().id, 3);

    // start = u32::MAX with len = u32::MAX: the end index would overflow a
    // 32-bit usize with plain addition; it must return an empty page.
    let range = s
        .contract
        .get_invoice_range(&s.freelancer, &u32::MAX, &u32::MAX);
    assert_eq!(range.len(), 0);
}

#[test]
fn get_invoice_range_caps_page_size() {
    let s = Fixture::new();

    // Create more invoices than the page cap.
    for i in 1..=55 {
        s.create_default_invoice(1_000_000i128 * i);
    }

    // A request for 55 invoices is capped at 50.
    let range = s.contract.get_invoice_range(&s.freelancer, &0, &55);
    assert_eq!(range.len(), 50);
    assert_eq!(range.get(0).unwrap().id, 1);
    assert_eq!(range.get(49).unwrap().id, 50);

    // The next page picks up where the cap left off.
    let range = s.contract.get_invoice_range(&s.freelancer, &50, &55);
    assert_eq!(range.len(), 5);
    assert_eq!(range.get(0).unwrap().id, 51);
}

#[test]
fn boundary_get_invoice_range_max_page_size_and_overflow_bounds() {
    let s = Fixture::new();

    for i in 1..=3 {
        s.create_default_invoice(1_000_000i128 * i);
    }

    // len = 0 returns empty without panicking.
    let empty = s.contract.get_invoice_range(&s.freelancer, &0, &0);
    assert_eq!(empty.len(), 0);

    // len = u32::MAX clamps to the number of stored invoices.
    let all = s.contract.get_invoice_range(&s.freelancer, &0, &u32::MAX);
    assert_eq!(all.len(), 3);
    assert_eq!(all.get(0).unwrap().id, 1);
    assert_eq!(all.get(2).unwrap().id, 3);

    // Non-zero start with len = u32::MAX clamps cleanly without overflow.
    let tail = s.contract.get_invoice_range(&s.freelancer, &1, &u32::MAX);
    assert_eq!(tail.len(), 2);
    assert_eq!(tail.get(0).unwrap().id, 2);
    assert_eq!(tail.get(1).unwrap().id, 3);

    // start = u32::MAX with len = u32::MAX saturates and returns empty.
    let overflow_safe = s
        .contract
        .get_invoice_range(&s.freelancer, &u32::MAX, &u32::MAX);
    assert_eq!(overflow_safe.len(), 0);
}

#[test]
fn get_client_history_tracks_invoices_owed() {
    let s = Fixture::new();
    let freelancer1 = Address::generate(&s.env);
    let freelancer2 = Address::generate(&s.env);

    // Client owes freelancer1 for 2 invoices.
    s.create_invoice_for(&freelancer1, &s.client, 1_000_000);
    s.create_invoice_for(&freelancer1, &s.client, 2_000_000);

    // Client owes freelancer2 for 1 invoice.
    s.create_invoice_for(&freelancer2, &s.client, 3_000_000);

    // Get client's history.
    let history = s.contract.get_client_history(&s.client);
    assert_eq!(history.len(), 3);
    assert_eq!(history.get(0).unwrap().id, 1);
    assert_eq!(history.get(1).unwrap().id, 2);
    assert_eq!(history.get(2).unwrap().id, 3);
}

#[test]
fn get_client_history_for_unknown_client_is_empty() {
    let s = Fixture::new();
    let stranger = Address::generate(&s.env);

    s.create_default_invoice(1_000_000);

    // Stranger hasn't been charged for anything.
    let history = s.contract.get_client_history(&stranger);
    assert_eq!(history.len(), 0);
}

// ---------------------------------------------------------------------------
// Resource Budget Regression Tests
// ---------------------------------------------------------------------------

#[test]
fn budget_regression_for_every_entrypoint() {
    extern crate std;
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let (token, token_admin) = create_token(&env, &admin);
    let (token2, _) = create_token(&env, &admin);

    // 1. constructor (runs atomically with registration)
    let (contract_id, init_b) = measure_budget(&env, || {
        env.register(InvoiceContract, (admin.clone(), token.clone()))
    });
    let contract = InvoiceContractClient::new(&env, &contract_id);
    std::println!("constructor: cpu={}, mem={}", init_b.cpu, init_b.mem);
    assert!(
        init_b.cpu < 200_000,
        "constructor cpu {} exceeded threshold 200,000",
        init_b.cpu
    );
    assert!(
        init_b.mem < 60_000,
        "constructor mem {} exceeded threshold 60,000",
        init_b.mem
    );

    // 2. add_allowed_token
    let (_, add_token_b) = measure_budget(&env, || {
        contract.add_allowed_token(&admin, &token2);
    });
    std::println!(
        "add_allowed_token: cpu={}, mem={}",
        add_token_b.cpu,
        add_token_b.mem
    );
    assert!(
        add_token_b.cpu < 200_000,
        "add_allowed_token cpu {} exceeded threshold 200,000",
        add_token_b.cpu
    );
    assert!(
        add_token_b.mem < 60_000,
        "add_allowed_token mem {} exceeded threshold 60,000",
        add_token_b.mem
    );

    // 3. create_invoice
    let freelancer = Address::generate(&env);
    let client = Address::generate(&env);
    token_admin.mint(&client, &10_000_000i128);

    let (id1, create_b) = measure_budget(&env, || {
        contract.create_invoice(
            &freelancer,
            &client,
            &1_000_000i128,
            &String::from_str(&env, "design services"),
            &1000u64,
        )
    });
    std::println!("create_invoice: cpu={}, mem={}", create_b.cpu, create_b.mem);
    assert!(
        create_b.cpu < 500_000,
        "create_invoice cpu {} exceeded threshold 500,000",
        create_b.cpu
    );
    assert!(
        create_b.mem < 200_000,
        "create_invoice mem {} exceeded threshold 200,000",
        create_b.mem
    );

    // 4. create_invoice_with_token
    let (id2, create_tok_b) = measure_budget(&env, || {
        contract.create_invoice_with_token(
            &freelancer,
            &client,
            &2_000_000i128,
            &String::from_str(&env, "development work"),
            &2000u64,
            &token2,
        )
    });
    std::println!(
        "create_invoice_with_token: cpu={}, mem={}",
        create_tok_b.cpu,
        create_tok_b.mem
    );
    assert!(
        create_tok_b.cpu < 500_000,
        "create_invoice_with_token cpu {} exceeded threshold 500,000",
        create_tok_b.cpu
    );
    assert!(
        create_tok_b.mem < 200_000,
        "create_invoice_with_token mem {} exceeded threshold 200,000",
        create_tok_b.mem
    );

    // 5. fund_invoice
    let (_, fund_b) = measure_budget(&env, || {
        contract.fund_invoice(&id1);
    });
    std::println!("fund_invoice: cpu={}, mem={}", fund_b.cpu, fund_b.mem);
    assert!(
        fund_b.cpu < 1_500_000,
        "fund_invoice cpu {} exceeded threshold 1,500,000",
        fund_b.cpu
    );
    assert!(
        fund_b.mem < 300_000,
        "fund_invoice mem {} exceeded threshold 300,000",
        fund_b.mem
    );

    // 6. release_funds
    let (_, release_b) = measure_budget(&env, || {
        contract.release_funds(&id1);
    });
    std::println!(
        "release_funds: cpu={}, mem={}",
        release_b.cpu,
        release_b.mem
    );
    assert!(
        release_b.cpu < 300_000,
        "release_funds cpu {} exceeded threshold 300,000",
        release_b.cpu
    );
    assert!(
        release_b.mem < 100_000,
        "release_funds mem {} exceeded threshold 100,000",
        release_b.mem
    );

    // 7. get_invoice
    let (_, get_inv_b) = measure_budget(&env, || {
        contract.get_invoice(&id1);
    });
    std::println!("get_invoice: cpu={}, mem={}", get_inv_b.cpu, get_inv_b.mem);
    assert!(
        get_inv_b.cpu < 300_000,
        "get_invoice cpu {} exceeded threshold 300,000",
        get_inv_b.cpu
    );
    assert!(
        get_inv_b.mem < 100_000,
        "get_invoice mem {} exceeded threshold 100,000",
        get_inv_b.mem
    );

    // 8. invoice_count
    let (_, count_b) = measure_budget(&env, || {
        contract.invoice_count();
    });
    std::println!("invoice_count: cpu={}, mem={}", count_b.cpu, count_b.mem);
    assert!(
        count_b.cpu < 200_000,
        "invoice_count cpu {} exceeded threshold 200,000",
        count_b.cpu
    );
    assert!(
        count_b.mem < 80_000,
        "invoice_count mem {} exceeded threshold 80,000",
        count_b.mem
    );

    // 9. get_invoice_range
    let (_, range_b) = measure_budget(&env, || {
        contract.get_invoice_range(&freelancer, &0u32, &10u32);
    });
    std::println!(
        "get_invoice_range: cpu={}, mem={}",
        range_b.cpu,
        range_b.mem
    );
    assert!(
        range_b.cpu < 600_000,
        "get_invoice_range cpu {} exceeded threshold 600,000",
        range_b.cpu
    );
    assert!(
        range_b.mem < 200_000,
        "get_invoice_range mem {} exceeded threshold 200,000",
        range_b.mem
    );

    // 10. get_client_history
    let (_, client_hist_b) = measure_budget(&env, || {
        contract.get_client_history(&client);
    });
    std::println!(
        "get_client_history: cpu={}, mem={}",
        client_hist_b.cpu,
        client_hist_b.mem
    );
    assert!(
        client_hist_b.cpu < 600_000,
        "get_client_history cpu {} exceeded threshold 600,000",
        client_hist_b.cpu
    );
    assert!(
        client_hist_b.mem < 200_000,
        "get_client_history mem {} exceeded threshold 200,000",
        client_hist_b.mem
    );

    // 11. default_token_address
    let (_, def_tok_b) = measure_budget(&env, || {
        contract.default_token_address();
    });
    std::println!(
        "default_token_address: cpu={}, mem={}",
        def_tok_b.cpu,
        def_tok_b.mem
    );
    assert!(
        def_tok_b.cpu < 200_000,
        "default_token_address cpu {} exceeded threshold 200,000",
        def_tok_b.cpu
    );
    assert!(
        def_tok_b.mem < 80_000,
        "default_token_address mem {} exceeded threshold 80,000",
        def_tok_b.mem
    );

    // 12. get_allowed_tokens
    let (_, allowed_tok_b) = measure_budget(&env, || {
        contract.get_allowed_tokens();
    });
    std::println!(
        "get_allowed_tokens: cpu={}, mem={}",
        allowed_tok_b.cpu,
        allowed_tok_b.mem
    );
    assert!(
        allowed_tok_b.cpu < 200_000,
        "get_allowed_tokens cpu {} exceeded threshold 200,000",
        allowed_tok_b.cpu
    );
    assert!(
        allowed_tok_b.mem < 80_000,
        "get_allowed_tokens mem {} exceeded threshold 80,000",
        allowed_tok_b.mem
    );

    // 13. version
    let (_, ver_b) = measure_budget(&env, || {
        contract.version();
    });
    std::println!("version: cpu={}, mem={}", ver_b.cpu, ver_b.mem);
    assert!(
        ver_b.cpu < 150_000,
        "version cpu {} exceeded threshold 150,000",
        ver_b.cpu
    );
    assert!(
        ver_b.mem < 60_000,
        "version mem {} exceeded threshold 60,000",
        ver_b.mem
    );

    // 14. get_invoice_history
    let (_, hist_b) = measure_budget(&env, || {
        contract.get_invoice_history(&freelancer);
    });
    std::println!(
        "get_invoice_history (2 invoices): cpu={}, mem={}",
        hist_b.cpu,
        hist_b.mem
    );
    assert!(
        hist_b.cpu < 600_000,
        "get_invoice_history cpu {} exceeded threshold 600,000",
        hist_b.cpu
    );
    assert!(
        hist_b.mem < 200_000,
        "get_invoice_history mem {} exceeded threshold 200,000",
        hist_b.mem
    );
    let _ = id2;
}

#[test]
fn test_history_reads_scale_with_invoice_count() {
    extern crate std;
    let s = Fixture::new();

    // Create 10 invoices for the freelancer
    let counts = [1usize, 3usize, 6usize, 10usize];
    let mut last_cpu = 0u64;
    let mut last_mem = 0u64;

    for &target in &counts {
        // Create invoices up to target count
        let current_count = s.contract.get_invoice_history(&s.freelancer).len() as usize;
        for i in current_count..target {
            s.contract.create_invoice(
                &s.freelancer,
                &s.client,
                &100_000i128,
                &String::from_str(&s.env, "consulting"),
                &(i as u64),
            );
        }

        let (invoices, metrics) =
            measure_budget(&s.env, || s.contract.get_invoice_history(&s.freelancer));
        assert_eq!(invoices.len() as usize, target);
        std::println!(
            "get_invoice_history for {} invoices: cpu={}, mem={}",
            target,
            metrics.cpu,
            metrics.mem
        );

        // Budget assertion for scaled reads: 10 invoices must consume < 1,500,000 CPU and < 450,000 memory
        assert!(
            metrics.cpu < 1_500_000,
            "History read for {} invoices cpu {} exceeded threshold 1,500,000",
            target,
            metrics.cpu
        );
        assert!(
            metrics.mem < 450_000,
            "History read for {} invoices mem {} exceeded threshold 450,000",
            target,
            metrics.mem
        );

        // Verify monotonic cost increase as history expands
        if last_cpu > 0 {
            assert!(
                metrics.cpu > last_cpu,
                "CPU should increase monotonically with history size"
            );
            assert!(
                metrics.mem > last_mem,
                "Memory should increase monotonically with history size"
            );
        }
        last_cpu = metrics.cpu;
        last_mem = metrics.mem;
    }
}
