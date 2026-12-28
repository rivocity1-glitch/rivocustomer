-- REVIEW-ONLY MIGRATION — DO NOT APPLY TO PRODUCTION WITHOUT APPROVAL.
-- Extends public.create_multi_vendor_orders to accept 'COD' or 'UPI_QR' payment_method
-- while keeping payment_status strictly 'pending' (never trusting client payment success).
-- Stores unique UPI transaction reference inside public.payments.gateway_response.

create or replace function public.create_multi_vendor_orders(p_orders jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_auth_user_id uuid := auth.uid();
  v_customer_id uuid;
  v_order jsonb;
  v_order_data jsonb;
  v_vendor_id uuid;
  v_address_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_payment_method text;
  v_upi_ref text;
  v_items_total numeric;
  v_subtotal numeric;
  v_delivery_fee numeric;
  v_platform_fee numeric;
  v_total_amount numeric;
  v_item_count integer;
  v_owned_item_count integer;
  v_summaries jsonb := '[]'::jsonb;
begin
  if v_auth_user_id is null then
    raise exception 'Authentication is required to place an order';
  end if;

  if jsonb_typeof(p_orders) is distinct from 'array'
     or jsonb_array_length(p_orders) = 0 then
    raise exception 'At least one vendor order is required';
  end if;
  if jsonb_array_length(p_orders) > 20 then
    raise exception 'A checkout cannot contain more than 20 vendor orders';
  end if;

  select id into v_customer_id
  from public.customers
  where auth_user_id = v_auth_user_id
  limit 1;
  if v_customer_id is null then
    raise exception 'Customer profile was not found for the authenticated user';
  end if;

  for v_order in select value from jsonb_array_elements(p_orders) as entries(value)
  loop
    v_order_data := v_order->'order';
    if jsonb_typeof(v_order_data) is distinct from 'object'
       or jsonb_typeof(v_order->'items') is distinct from 'array'
       or jsonb_array_length(v_order->'items') = 0 then
      raise exception 'Each vendor order must include order details and at least one item';
    end if;

    v_vendor_id := nullif(v_order_data->>'vendor_id', '')::uuid;
    v_address_id := nullif(v_order_data->>'customer_address_id', '')::uuid;
    v_order_number := nullif(trim(v_order_data->>'order_number'), '');
    if v_vendor_id is null or v_address_id is null or v_order_number is null then
      raise exception 'Vendor, delivery address and order number are required';
    end if;

    -- Allow only COD or UPI_QR; always force payment_status = 'pending' server-side.
    v_payment_method := upper(coalesce(nullif(trim(v_order_data->>'payment_method'), ''), 'COD'));
    if v_payment_method not in ('COD', 'UPI_QR') then
      raise exception 'Unsupported payment method: %', v_payment_method;
    end if;
    v_upi_ref := nullif(trim(v_order_data->>'upi_ref'), '');

    if nullif(v_order_data->>'customer_id', '')::uuid is distinct from v_customer_id
       or nullif(v_order_data->>'customer_auth_id', '')::uuid is distinct from v_auth_user_id then
      raise exception 'Order customer does not match the authenticated customer';
    end if;

    if not exists (
      select 1 from public.customer_addresses
      where id = v_address_id and customer_id = v_customer_id
    ) then
      raise exception 'Delivery address does not belong to this customer';
    end if;
    if not exists (select 1 from public.vendors where id = v_vendor_id) then
      raise exception 'Vendor was not found';
    end if;

    select count(*) into v_item_count
    from jsonb_to_recordset(v_order->'items') as item(product_id uuid);
    select count(*) into v_owned_item_count
    from jsonb_to_recordset(v_order->'items') as item(product_id uuid)
    join public.products p on p.id = item.product_id and p.vendor_id = v_vendor_id;
    if v_item_count = 0 or v_item_count <> v_owned_item_count then
      raise exception 'One or more order items do not belong to the selected vendor';
    end if;

    select coalesce(sum(item.total_price), 0) into v_items_total
    from jsonb_to_recordset(v_order->'items') as item(total_price numeric);
    v_subtotal := coalesce(nullif(v_order_data->>'subtotal', '')::numeric, 0);
    v_delivery_fee := coalesce(nullif(v_order_data->>'delivery_fee', '')::numeric, 0);
    v_platform_fee := coalesce(nullif(v_order_data->>'platform_fee', '')::numeric, 0);
    v_total_amount := coalesce(nullif(v_order_data->>'total_amount', '')::numeric, 0);

    if abs(v_items_total - v_subtotal) > 0.02 then
      raise exception 'Order subtotal does not match the item totals';
    end if;
    if abs((v_subtotal + v_delivery_fee + v_platform_fee) - v_total_amount) > 0.02 then
      raise exception 'Order total does not match its subtotal and fees';
    end if;

    insert into public.orders (
      order_number, customer_id, customer_auth_id, customer_address_id, vendor_id,
      subtotal, delivery_fee, platform_fee, total_amount, payment_status, order_status,
      payment_method, delivery_code, delivery_distance_km, actual_distance_km,
      chargeable_distance_km, rider_earning, rivo_delivery_margin, vendor_commission,
      vendor_earning, settled_vendor, settled_rider
    )
    values (
      v_order_number, v_customer_id, v_auth_user_id, v_address_id, v_vendor_id,
      v_subtotal, v_delivery_fee, v_platform_fee, v_total_amount, 'pending', 'pending',
      v_payment_method, nullif(v_order_data->>'delivery_code', ''),
      nullif(v_order_data->>'delivery_distance_km', '')::numeric,
      nullif(v_order_data->>'actual_distance_km', '')::numeric,
      nullif(v_order_data->>'chargeable_distance_km', '')::integer,
      coalesce(nullif(v_order_data->>'rider_earning', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'rivo_delivery_margin', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'vendor_commission', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'vendor_earning', '')::numeric, 0),
      false, false
    )
    returning id, order_number into v_order_id, v_order_number;

    insert into public.order_items (
      order_id, product_id, quantity, loose_quantity, quantity_unit,
      unit_price, total_price, product_name, gst_rate, taxable_value,
      gst_amount, cgst_amount, sgst_amount, igst_amount, hsn_code
    )
    select
      v_order_id, item.product_id, item.quantity, item.loose_quantity, item.quantity_unit,
      item.unit_price, item.total_price, item.product_name, coalesce(item.gst_rate, 0),
      coalesce(item.taxable_value, 0), coalesce(item.gst_amount, 0),
      coalesce(item.cgst_amount, 0), coalesce(item.sgst_amount, 0),
      coalesce(item.igst_amount, 0), item.hsn_code
    from jsonb_to_recordset(v_order->'items') as item(
      product_id uuid, quantity integer, loose_quantity numeric, quantity_unit text,
      unit_price numeric, total_price numeric, product_name text, gst_rate numeric,
      taxable_value numeric, gst_amount numeric, cgst_amount numeric,
      sgst_amount numeric, igst_amount numeric, hsn_code text
    );

    insert into public.payments (
      order_id, amount, payment_method, payment_status, gateway_name, gateway_response
    )
    values (
      v_order_id,
      v_total_amount,
      v_payment_method,
      'pending',
      case when v_payment_method = 'UPI_QR' then 'upi_qr' else null end,
      case when v_payment_method = 'UPI_QR'
        then jsonb_build_object(
          'lifecycle_state', 'PENDING',
          'upi_ref', v_upi_ref,
          'verified', false
        )
        else null
      end
    );

    v_summaries := v_summaries || jsonb_build_array(jsonb_build_object(
      'order_id', v_order_id, 'order_number', v_order_number,
      'store_name', coalesce(nullif(v_order->>'store_name', ''), 'Partner Store'),
      'total_amount', v_total_amount, 'otp', v_order_data->>'delivery_code',
      'payment_method', v_payment_method
    ));
  end loop;

  return jsonb_build_object('orders', v_summaries);
end;
$function$;
