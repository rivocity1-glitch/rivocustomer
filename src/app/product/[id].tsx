import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Dimensions, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { addToCart, cart } from '../../lib/cart';
import { supabase } from '../../lib/supabase';

const { width: windowWidth } = Dimensions.get('window');

function parseProductImages(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && !!item);
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string' && !!item);
  } catch {}
  return [value];
}

export default function ProductScreen() {
  const { id } = useLocalSearchParams();
  const [product, setProduct] = useState<any>(null);
  const [relatedProducts, setRelatedProducts] = useState<any[]>([]);
  const [packOptions, setPackOptions] = useState<any[]>([]);
  const [isInCart, setIsInCart] = useState<boolean>(false);
  const [imageIndex, setImageIndex] = useState(0);
  const [looseQuantity, setLooseQuantity] = useState<number>(1);
  const [quantityError, setQuantityError] = useState('');
  const [variationGroups, setVariationGroups] = useState<any[]>([]);
  const [availableVariants, setAvailableVariants] = useState<any[]>([]);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [variantsLoading, setVariantsLoading] = useState(false);

  useEffect(() => {
    loadProduct();
  }, [id]);

  useEffect(() => {
    if (product) checkCartStatus();
  }, [product]);

  useEffect(() => {
    if (product?.allow_loose_quantity === true) {
      const minimum = Number(product.loose_min_quantity || 1);
      setLooseQuantity(minimum);
      setQuantityError('');
    }
  }, [product?.id, product?.allow_loose_quantity, product?.loose_min_quantity]);

  async function loadProduct() {
    const productId = Array.isArray(id) ? id[0] : id;
    if (!productId) return;

    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('id', productId)
      .eq('status', 'active')
      .gt('stock', 0)
      .maybeSingle();

    if (error) {
      console.error('Could not load product:', error);
      return;
    }
    if (!data) {
      setProduct(null);
      setRelatedProducts([]);
      return;
    }

    let productWithImageFallback = data;
    if (!parseProductImages(data.image_url).length && data.universal_product_id) {
      const { data: sharedImages, error: sharedImageError } = await supabase
        .from('universal_product_images')
        .select('image_url, is_primary, created_at')
        .eq('universal_product_id', data.universal_product_id)
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true });

      if (sharedImageError) {
        console.warn('Shared product images could not be loaded:', sharedImageError.message);
      }

      const sharedUrls = (sharedImages || [])
        .flatMap((row: any) => parseProductImages(row.image_url))
        .filter((url: string, index: number, all: string[]) => all.indexOf(url) === index)
        .slice(0, 5);

      let fallbackUrls = sharedUrls;
      if (!fallbackUrls.length) {
        const { data: universalProduct, error: universalError } = await supabase
          .from('universal_products')
          .select('image_url')
          .eq('id', data.universal_product_id)
          .maybeSingle();
        if (universalError) {
          console.warn('Universal product image fallback could not be loaded:', universalError.message);
        } else {
          fallbackUrls = parseProductImages(universalProduct?.image_url).slice(0, 5);
        }
      }

      if (fallbackUrls.length) {
        productWithImageFallback = {
          ...data,
          image_url: JSON.stringify(fallbackUrls),
        };
      }
    }

    setProduct(productWithImageFallback);
    setImageIndex(0);
    void loadProductVariants(productId);

    // Load pack options from the same universal product family, not merely equal product names.
    if (data.vendor_id && data.universal_product_family_id) {
      const { data: siblingRows, error: siblingError } = await supabase
        .from('products')
        .select('id,name,brand,product_variant,pack_size,weight,packaging_type,price,mrp,stock,universal_product_family_id')
        .eq('vendor_id', data.vendor_id)
        .eq('universal_product_family_id', data.universal_product_family_id)
        .eq('status', 'active')
        .gt('stock', 0);
      if (siblingError) {
        console.warn('Pack options could not be loaded:', siblingError.message);
        setPackOptions([]);
      } else {
        const siblings = (siblingRows || []).filter((row: any) =>
          String(row.brand || '').trim().toLowerCase() === String(data.brand || '').trim().toLowerCase() &&
          String(row.product_variant || '').trim().toLowerCase() === String(data.product_variant || '').trim().toLowerCase()
        );
        setPackOptions(siblings.sort((a: any, b: any) =>
          String(a.pack_size || a.weight || '').localeCompare(String(b.pack_size || b.weight || ''), undefined, { numeric: true })
        ));
      }
    } else if (data.vendor_id) {
      // Legacy fallback for listings not yet linked to a family.
      const { data: siblingRows, error: siblingError } = await supabase
        .from('products')
        .select('id,name,brand,product_variant,pack_size,weight,packaging_type,price,mrp,stock')
        .eq('vendor_id', data.vendor_id)
        .eq('name', data.name)
        .eq('status', 'active')
        .gt('stock', 0);
      if (siblingError) {
        console.warn('Legacy pack options could not be loaded:', siblingError.message);
        setPackOptions([]);
      } else {
        const siblings = (siblingRows || []).filter((row: any) =>
          String(row.brand || '').trim().toLowerCase() === String(data.brand || '').trim().toLowerCase() &&
          String(row.product_variant || '').trim().toLowerCase() === String(data.product_variant || '').trim().toLowerCase()
        );
        setPackOptions(siblings.sort((a: any, b: any) =>
          String(a.pack_size || a.weight || '').localeCompare(String(b.pack_size || b.weight || ''), undefined, { numeric: true })
        ));
      }
    } else {
      setPackOptions([]);
    }

    // Load related products with shared catalogue image fallbacks.
    if (data.vendor_id) {
      const { data: relatedData, error: relatedError } = await supabase
        .from('products')
        .select('id, name, price, image_url, vendor_id, universal_product_id')
        .eq('vendor_id', data.vendor_id)
        .eq('status', 'active')
        .gt('stock', 0)
        .neq('id', productId)
        .order('name', { ascending: true })
        .limit(6);

      if (relatedError) {
        console.warn('Related products could not be loaded:', relatedError.message);
      } else {
        const relatedRows = relatedData || [];
        const relatedMasterIds = Array.from(new Set(
          relatedRows
            .filter((row: any) => !parseProductImages(row.image_url).length)
            .map((row: any) => row.universal_product_id)
            .filter((value: unknown): value is string => typeof value === 'string' && !!value)
        ));
        const relatedImages = new Map<string, string[]>();
        const relatedCanonicalImages = new Map<string, unknown>();
        if (relatedMasterIds.length > 0) {
          const [galleryResult, masterResult] = await Promise.all([
            supabase.from('universal_product_images')
              .select('universal_product_id,image_url,is_primary,created_at')
              .in('universal_product_id', relatedMasterIds)
              .order('is_primary', { ascending: false })
              .order('created_at', { ascending: true }),
            supabase.from('universal_products')
              .select('id,image_url')
              .in('id', relatedMasterIds)
          ]);
          if (galleryResult.error) {
            console.warn('Related shared images could not be loaded:', galleryResult.error.message);
          } else {
            (galleryResult.data || []).forEach((row: any) => {
              const urls = parseProductImages(row.image_url);
              const current = relatedImages.get(row.universal_product_id) || [];
              urls.forEach(url => {
                if (!current.includes(url) && current.length < 5) current.push(url);
              });
              relatedImages.set(row.universal_product_id, current);
            });
          }
          if (masterResult.error) {
            console.warn('Related canonical images could not be loaded:', masterResult.error.message);
          } else {
            (masterResult.data || []).forEach((row: any) => relatedCanonicalImages.set(row.id, row.image_url));
          }
        }
        setRelatedProducts(relatedRows.map((row: any) => {
          if (parseProductImages(row.image_url).length > 0) return row;
          const gallery = row.universal_product_id ? relatedImages.get(row.universal_product_id) || [] : [];
          const canonical = row.universal_product_id ? parseProductImages(relatedCanonicalImages.get(row.universal_product_id)) : [];
          const fallback = gallery.length ? gallery : canonical;
          return fallback.length ? { ...row, image_url: JSON.stringify(fallback.slice(0, 5)) } : row;
        }));
      }
    }
  }

  async function loadProductVariants(productId: string) {
    setVariantsLoading(true);
    try {
      const { data: groups, error: groupsError } = await supabase
        .from('product_variation_groups')
        .select('id,name,display_name,display_type,display_order')
        .eq('product_id', productId)
        .eq('is_active', true)
        .order('display_order');
      if (groupsError) throw groupsError;
      const activeGroups = groups || [];
      if (!activeGroups.length) {
        setVariationGroups([]);
        setAvailableVariants([]);
        setSelectedOptions({});
        return;
      }
      const groupIds = activeGroups.map((group: any) => group.id);
      const { data: options, error: optionsError } = await supabase
        .from('product_variation_options')
        .select('id,variation_group_id,value,display_value,display_order')
        .in('variation_group_id', groupIds)
        .order('display_order');
      if (optionsError) throw optionsError;
      const { data: variants, error: variantsError } = await supabase
        .from('product_variants')
        .select('id,product_id,name,sku,barcode,price,mrp,stock,status,option_signature')
        .eq('product_id', productId)
        .in('status', ['active', 'out_of_stock']);
      if (variantsError) throw variantsError;
      const variantIds = (variants || []).map((variant: any) => variant.id);
      const { data: links, error: linksError } = variantIds.length
        ? await supabase.from('product_variant_options').select('variant_id,option_id').in('variant_id', variantIds)
        : { data: [], error: null };
      if (linksError) throw linksError;
      setVariationGroups(activeGroups.map((group: any) => ({
        ...group,
        label: group.display_name || group.name,
        options: (options || []).filter((option: any) => option.variation_group_id === group.id)
      })));
      setAvailableVariants((variants || []).map((variant: any) => ({
        ...variant,
        optionIds: (links || []).filter((link: any) => link.variant_id === variant.id).map((link: any) => link.option_id)
      })));
      setSelectedOptions({});
    } catch (error) {
      console.error('Could not load product variants:', error);
      setVariationGroups([]);
      setAvailableVariants([]);
    } finally {
      setVariantsLoading(false);
    }
  }

  function checkCartStatus() {
    try {
      const productId = Array.isArray(id) ? id[0] : id;
      setIsInCart(cart.some((item: any) => String(item.id) === String(productId)));
    } catch (e) {
      console.error('Error checking cart status:', e);
    }
  }

  if (!product) return (
    <View style={styles.loadingContainer}>
      <ActivityIndicator size="large" color="#22CC71" />
      <Text style={styles.loadingText}>Loading details...</Text>
    </View>
  );

  const selectedVariant = variationGroups.length && Object.keys(selectedOptions).length === variationGroups.length
    ? availableVariants.find((variant: any) => variationGroups.every((group: any) => {
        const chosen = group.options.find((option: any) => option.id === selectedOptions[group.id]);
        return chosen && variant.optionIds.includes(chosen.id);
      }))
    : null;
  const variantSelectionRequired = variationGroups.length > 0;
  const sellingPrice = Number(selectedVariant?.price ?? product.price ?? 0);
  const actualMrp = Number(selectedVariant?.mrp ?? product.mrp ?? sellingPrice);
  const availableStock = selectedVariant ? Number(selectedVariant.stock || 0) : Number(product.stock || 0);
  const totalSavings = Math.max(0, actualMrp - sellingPrice);
  const daysLeft = product.expiry_date
    ? Math.ceil((new Date(product.expiry_date).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
    : null;
  // Vendor-uploaded product photos take priority; shared images are fallback only.
  
  const vendorImages = parseProductImages(product.image_url);
  const images = vendorImages;
  const looseMin = Number(product.loose_min_quantity || 0);
  const looseMax = Number(product.loose_max_quantity || 0);
  const looseStep = Number(product.loose_step_quantity || 1);
  const addProductToCart = () => {
    if (variantSelectionRequired && !selectedVariant) {
      setQuantityError('Select one option from every variation group.');
      return;
    }
    if (selectedVariant && Number(selectedVariant.stock || 0) <= 0) {
      setQuantityError('This variant is currently out of stock.');
      return;
    }
    const cartProduct = selectedVariant ? {
      ...product,
      image_url: images[0] || product.image_url || null,
      id: product.id,
      cart_key: `${product.id}::${selectedVariant.id}`,
      variant_id: selectedVariant.id,
      variant_name: selectedVariant.name,
      name: product.name,
      price: Number(selectedVariant.price),
      mrp: selectedVariant.mrp,
      stock: Number(selectedVariant.stock || 0)
    } : {
      ...product,
      image_url: images[0] || product.image_url || null,
      variant_name: null
    };
    if (product.allow_loose_quantity === true) {
      const stepCount = Math.round((looseQuantity - looseMin) / looseStep);
      const alignedQuantity = looseMin + stepCount * looseStep;
      if (!Number.isFinite(looseQuantity) || looseQuantity < looseMin || looseQuantity > looseMax || Math.abs(alignedQuantity - looseQuantity) > 0.000001) {
        setQuantityError(`Choose between ${looseMin} and ${looseMax} ${product.loose_unit || ''} in steps of ${looseStep}.`);
        return;
      }
      const added = addToCart({ ...cartProduct, cart_quantity: looseQuantity, quantity_unit: product.loose_unit || product.weight || '' });
      if (!added) return;
      router.replace('/cart');
      return;
    }
    if (!isInCart || selectedVariant) addToCart(cartProduct);
    router.replace('/cart');
  };

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.navHeader}>
          <Pressable onPress={() => router.back()} style={styles.backIconButton}><Text style={styles.backIconText}>←</Text></Pressable>
          <Text style={styles.navTitle} numberOfLines={1}>{product.name}</Text>
        </View>

        <View style={styles.imageContainer}>
          {images.length > 0 ? (
            <>
              <ScrollView
                horizontal pagingEnabled showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={event => setImageIndex(Math.round(event.nativeEvent.contentOffset.x / windowWidth))}
                style={[styles.imageGalleryScroll, { width: windowWidth }]}
              >
                {images.map((imageUrl, index) => (
                  <View key={`${imageUrl}-${index}`} style={[styles.imageSlide, { width: windowWidth }]}>
                    <Image source={{ uri: imageUrl }} style={styles.productImage} resizeMode="contain" onError={(event) => console.warn('Customer product detail image failed to load:', product.name, imageUrl, event.nativeEvent.error)} onLoad={() => console.log('Customer product detail image loaded:', product.name)} />
                  </View>
                ))}
              </ScrollView>
              {images.length > 1 && (
                <View style={styles.imageDotsRow}>
                  {images.map((_, index) => (
                    <View key={index} style={[styles.imageDot, index === imageIndex && styles.imageDotActive]} />
                  ))}
                </View>
              )}
            </>
          ) : (
            <View style={styles.fallbackGraphic}><Text style={styles.fallbackLetter}>{product.name?.charAt(0).toUpperCase() || 'P'}</Text></View>
          )}
        </View>

        <View style={styles.metaMainCard}>
          <View style={styles.badgeLineRow}>
            {product.is_exclusive === true && <View style={{ backgroundColor: '#0D0D0D', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 }}><Text style={{ color: '#A8E63A', fontSize: 10, fontWeight: '900' }}>RIVO EXCLUSIVE</Text></View>}
            <View style={[styles.stockStatusBadgeContainer, { backgroundColor: availableStock === 0 ? '#EF444415' : availableStock <= 5 ? '#F9731615' : '#22CC7115' }]}>
              <Text style={[styles.stockStatusBadgeText, { color: availableStock === 0 ? '#EF4444' : availableStock <= 5 ? '#F97316' : '#22CC71' }]}>
                {availableStock === 0 ? '• Out of Stock' : availableStock <= 5 ? `• Only ${availableStock} Left` : '• In Stock'}
              </Text>
            </View>
            <View style={styles.deliverySpeedBadge}><Text style={styles.deliverySpeedText}>⚡ 10 MINS</Text></View>
          </View>
          <Text style={styles.productTitleText}>{product.name}</Text>
          {product.is_exclusive === true && <View style={{ alignSelf: 'flex-start', marginTop: 10, backgroundColor: '#0D0D0D', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 }}><Text style={{ color: '#A8E63A', fontSize: 11, fontWeight: '900' }}>RIVO EXCLUSIVE</Text></View>}
          {product.allow_loose_quantity === true && <View style={{ marginTop: 16, padding: 14, borderRadius: 14, backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0' }}>
            <Text style={{ color: '#166534', fontWeight: '800', fontSize: 14 }}>Order loose quantity</Text>
            <Text style={{ color: '#64748B', fontSize: 12, marginTop: 4 }}>Minimum {looseMin} · Maximum {looseMax} · Step {looseStep} {product.loose_unit || ''}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
              <Pressable onPress={() => { setQuantityError(''); setLooseQuantity(q => Math.max(looseMin, Number((q - looseStep).toFixed(3)))); }} style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 22, fontWeight: '800', color: '#166534' }}>−</Text></Pressable>
              <View style={{ flex: 1, alignItems: 'center' }}><Text style={{ fontSize: 20, fontWeight: '900', color: '#14532D' }}>{looseQuantity} {product.loose_unit || ''}</Text><Text style={{ color: '#64748B', fontSize: 11 }}>₹{(sellingPrice * looseQuantity * (['gm', 'ml'].includes(String(product.loose_unit || '').toLowerCase()) ? 0.001 : 1)).toFixed(2)} estimated</Text></View>
              <Pressable onPress={() => { setQuantityError(''); setLooseQuantity(q => Math.min(looseMax, Number((q + looseStep).toFixed(3)))); }} style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 22, fontWeight: '800', color: '#166534' }}>+</Text></Pressable>
            </View>
            {!!quantityError && <Text style={{ color: '#DC2626', fontSize: 11, marginTop: 8 }}>{quantityError}</Text>}
          </View>}
          {variationGroups.length > 0 ? (
            <Text style={styles.quantityMetricLabel}>
              {availableVariants.filter((variant: any) => Number(variant.stock || 0) > 0).length} options available
            </Text>
          ) : (
            <Text style={styles.quantityMetricLabel}>
              {[product.pack_size || product.weight, product.product_variant].filter(Boolean).join(' · ') || 'Per item'}
            </Text>
          )}
          <View style={styles.pricingLayoutBlock}>
            <View style={styles.priceContainerRow}><Text style={styles.currentPriceLabel}>₹{sellingPrice}</Text><Text style={styles.mrpLabel}>MRP ₹{actualMrp}</Text></View>
            <View style={styles.savingsBoxTag}><Text style={styles.savingsBoxText}>{totalSavings > 0 ? `Save ₹${totalSavings}` : 'Best Price'}</Text></View>
          </View>
        </View>

        {packOptions.length > 1 && (
          <View style={styles.contentDataSectionCard}>
            <Text style={styles.sectionHeadingText}>Available pack sizes</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 12 }}>
              {packOptions.map((option: any) => {
                const active = String(option.id) === String(product.id);
                const label = [option.pack_size || option.weight || 'Pack', option.packaging_type]
                  .filter(Boolean).join(' ');
                return (
                  <Pressable
                    key={option.id}
                    onPress={() => {
                      if (!active) router.replace({ pathname: '/product/[id]', params: { id: option.id } } as any);
                    }}
                    style={{
                      minWidth: 92,
                      paddingHorizontal: 13,
                      paddingVertical: 10,
                      borderRadius: 10,
                      borderWidth: 1.5,
                      borderColor: active ? '#16A34A' : '#E2E8F0',
                      backgroundColor: active ? '#F0FDF4' : '#FFFFFF',
                    }}
                  >
                    <Text style={{ color: active ? '#166534' : '#334155', fontSize: 12, fontWeight: '800', textAlign: 'center' }}>{label}</Text>
                    <Text style={{ color: '#0D0D0D', fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 4 }}>₹{Number(option.price).toFixed(2)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {variationGroups.length > 0 && (
          <View style={styles.contentDataSectionCard}>
            <Text style={styles.sectionHeadingText}>{variationGroups.length === 1 && /pack|volume|quantity|packaging/i.test(String(variationGroups[0].label)) ? "Choose pack size" : "Choose options"}</Text>
            {variantsLoading ? <ActivityIndicator color="#22CC71" /> : variationGroups.map((group: any) => (
              <View key={group.id} style={{ marginTop: 12 }}>
                <Text style={{ color: '#0D0D0D', fontWeight: '800', marginBottom: 8 }}>{group.label}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {group.options.map((option: any) => {
                    const active = selectedOptions[group.id] === option.id;
                    return <Pressable key={option.id} onPress={() => {
                      setSelectedOptions(current => ({ ...current, [group.id]: option.id }));
                      setQuantityError('');
                    }} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: active ? '#22CC71' : '#E2E8F0', backgroundColor: active ? '#E8FBF0' : '#FFFFFF' }}>
                      <Text style={{ color: active ? '#166534' : '#334155', fontWeight: '700', fontSize: 12 }}>{option.display_value || option.value}</Text>
                    </Pressable>;
                  })}
                </View>
              </View>
            ))}
            {selectedVariant && <View style={{ marginTop: 14, padding: 12, backgroundColor: '#F0FDF4', borderRadius: 10 }}>
              <Text style={{ color: '#166534', fontWeight: '800' }}>Selected: {selectedVariant.name}</Text>
              <Text style={{ color: '#166534', marginTop: 4 }}>₹{Number(selectedVariant.price).toFixed(2)} · {Number(selectedVariant.stock || 0) > 0 ? `${selectedVariant.stock} available` : 'Out of stock'}</Text>
            </View>}
          </View>
        )}
        {product.expiry_date && (
          <View style={styles.expiryAlertCard}><View style={styles.expiryLeftBlock}><Text style={styles.expiryCalendarIcon}>📅</Text><View><Text style={styles.expiryTitleLabel}>Expiry Timeline Information</Text><Text style={styles.expiryDetailText}>Best Before: {product.expiry_date}</Text></View></View>{daysLeft !== null && <View style={styles.daysCounterBadge}><Text style={styles.daysCounterText}>{daysLeft} days left</Text></View>}</View>
        )}

        <View style={styles.contentDataSectionCard}><Text style={styles.sectionHeadingText}>Product Details</Text><Text style={styles.bodyDescriptionParagraph}>{product.description || 'No specific description available.'}</Text></View>
        <View style={styles.contentDataSectionCard}>
          <Text style={styles.sectionHeadingText}>Product Information</Text>
          <View style={styles.infoGridRow}><Text style={styles.infoGridLabel}>Item ID Code</Text><Text style={styles.infoGridValue}>#RIV-{product.id?.slice(0, 8).toUpperCase()}</Text></View>
          <View style={styles.infoGridSeparator} />
          <View style={styles.infoGridRow}><Text style={styles.infoGridLabel}>Storage Condition</Text><Text style={styles.infoGridValue}>Cool and dry place</Text></View>
          <View style={styles.infoGridSeparator} />
          <View style={styles.infoGridRow}><Text style={styles.infoGridLabel}>Disclaimer</Text><Text style={styles.infoGridValueFallback}>Every effort is made to maintain accuracy.</Text></View>
        </View>

        {relatedProducts.length > 0 && <View style={styles.relatedProductsWrapper}><Text style={styles.sectionHeadingText}>More from this store</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.relatedScrollContent}>{relatedProducts.map(item => <Pressable key={item.id} onPress={() => router.push(`/product/${item.id}`)} style={styles.placeholderRelatedCard}><View style={styles.placeholderMiniImage}>{parseProductImages(item.image_url)[0] ? <Image source={{ uri: parseProductImages(item.image_url)[0] }} style={styles.relatedProductMiniImage} resizeMode="contain" /> : <Text style={styles.placeholderBoxIcon}>📦</Text>}</View><Text style={styles.placeholderCardTitle} numberOfLines={1}>{item.name}</Text><Text style={styles.placeholderCardPrice}>₹{item.price}</Text></Pressable>)}</ScrollView></View>}
      </ScrollView>

      <View style={styles.stickyActionFooterBar}><View style={styles.footerPricingDisplayArea}><Text style={styles.footerTotalPriceText}>₹{sellingPrice}</Text><Text style={styles.footerMutedSubtitle}>Inclusive of standard retail taxes</Text></View><Pressable disabled={availableStock === 0 || (variantSelectionRequired && !selectedVariant)} onPress={addProductToCart} style={[styles.primaryActionButton, availableStock === 0 || (variantSelectionRequired && !selectedVariant) ? styles.disabledStateButton : styles.activeStateButton]}><Text style={styles.primaryActionButtonTextLabel}>{availableStock === 0 ? 'Out Of Stock' : isInCart ? 'View Cart' : product.allow_loose_quantity === true ? 'Add selected quantity' : 'Add To Cart'}</Text></Pressable></View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' }, loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFFFFF' }, loadingText: { marginTop: 12, color: '#64748B', fontWeight: '600', fontSize: 14 }, scrollContent: { paddingBottom: 130 },
  navHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 48, paddingBottom: 14, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderColor: '#EEF2F4', gap: 14 }, backIconButton: { width: 36, height: 36, borderRadius: 12, backgroundColor: '#F7F8FA', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#EAEFF3' }, backIconText: { fontSize: 18, fontWeight: '700', color: '#0D0D0D' }, navTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: '#0D0D0D', letterSpacing: -0.3 },
  imageContainer: { width: '100%', height: 310, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', position: 'relative', borderBottomWidth: 1, borderColor: '#EEF2F4' }, imageGalleryScroll: { width: '100%', height: '100%' }, imageSlide: { width: windowWidth, height: 300, alignItems: 'center', justifyContent: 'center' }, productImage: { width: '85%', height: '85%' }, imageDotsRow: { position: 'absolute', bottom: 12, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }, imageDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#CBD5E1' }, imageDotActive: { width: 18, backgroundColor: '#22CC71' },
  fallbackGraphic: { width: 120, height: 120, borderRadius: 40, backgroundColor: '#E2E8F0', alignItems: 'center', justifyContent: 'center' }, fallbackLetter: { fontSize: 48, fontWeight: '900', color: '#64748B' },
  metaMainCard: { backgroundColor: '#FFFFFF', padding: 20, borderBottomWidth: 8, borderColor: '#F8FAFC' }, badgeLineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }, stockStatusBadgeContainer: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 }, stockStatusBadgeText: { fontSize: 12, fontWeight: '800' }, deliverySpeedBadge: { backgroundColor: '#22CC7110', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 }, deliverySpeedText: { fontSize: 11, fontWeight: '900', color: '#22CC71', letterSpacing: 0.2 }, productTitleText: { fontSize: 22, fontWeight: '900', color: '#0D0D0D', lineHeight: 28, letterSpacing: -0.5 }, quantityMetricLabel: { fontSize: 14, color: '#64748B', marginTop: 4, fontWeight: '500' }, pricingLayoutBlock: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 18, backgroundColor: '#F8FAFC', padding: 15, borderRadius: 18, borderWidth: 1, borderColor: '#E8EDF1' }, priceContainerRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 }, currentPriceLabel: { fontSize: 24, fontWeight: '900', color: '#0D0D0D' }, mrpLabel: { fontSize: 14, color: '#94A3B8', textDecorationLine: 'line-through', fontWeight: '600' }, savingsBoxTag: { backgroundColor: '#22CC71', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 }, savingsBoxText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  expiryAlertCard: { backgroundColor: '#FFFFFF', paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 8, borderColor: '#F7F8FA' }, expiryLeftBlock: { flexDirection: 'row', alignItems: 'center', gap: 12 }, expiryCalendarIcon: { fontSize: 22 }, expiryTitleLabel: { fontSize: 13, fontWeight: '800', color: '#0D0D0D' }, expiryDetailText: { fontSize: 12, color: '#64748B', marginTop: 1, fontWeight: '500' }, daysCounterBadge: { backgroundColor: '#F9731610', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }, daysCounterText: { fontSize: 11, fontWeight: '700', color: '#F97316' }, contentDataSectionCard: { backgroundColor: '#FFFFFF', padding: 20, borderBottomWidth: 8, borderColor: '#F7F8FA' }, sectionHeadingText: { fontSize: 16, fontWeight: '900', color: '#0D0D0D', letterSpacing: -0.2, marginBottom: 12 }, bodyDescriptionParagraph: { fontSize: 14, color: '#475569', lineHeight: 22, fontWeight: '500' }, infoGridRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }, infoGridLabel: { fontSize: 13, color: '#64748B', fontWeight: '500' }, infoGridValue: { fontSize: 13, color: '#0D0D0D', fontWeight: '700' }, infoGridValueFallback: { fontSize: 12, color: '#94A3B8', fontWeight: '500', maxWidth: '60%', textAlign: 'right' }, infoGridSeparator: { height: 1, backgroundColor: '#F1F5F9', marginVertical: 10 }, relatedProductsWrapper: { backgroundColor: '#FFFFFF', paddingTop: 20, paddingBottom: 40 }, relatedScrollContent: { paddingHorizontal: 20, gap: 12, marginTop: 4 }, placeholderRelatedCard: { width: 160, backgroundColor: '#F7F8FA', borderRadius: 16, padding: 12, borderWidth: 1, borderColor: '#EAEFF3' }, placeholderMiniImage: { width: '100%', height: 90, borderRadius: 10, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }, relatedProductMiniImage: { width: '90%', height: '90%' }, placeholderBoxIcon: { fontSize: 20 }, placeholderCardTitle: { fontSize: 12, fontWeight: '700', color: '#0D0D0D' }, placeholderCardPrice: { fontSize: 13, fontWeight: '900', color: '#22CC71', marginTop: 4 }, stickyActionFooterBar: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderColor: '#EEF2F4', paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', elevation: 14 }, footerPricingDisplayArea: { flexDirection: 'column' }, footerTotalPriceText: { fontSize: 22, fontWeight: '900', color: '#0D0D0D' }, footerMutedSubtitle: { fontSize: 11, color: '#94A3B8', fontWeight: '500', marginTop: 2 }, primaryActionButton: { paddingVertical: 14, paddingHorizontal: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', minWidth: 160 }, activeStateButton: { backgroundColor: '#16A34A' }, disabledStateButton: { backgroundColor: '#94A3B8' }, primaryActionButtonTextLabel: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 }
});