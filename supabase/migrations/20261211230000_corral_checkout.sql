-- ZIP suggestions from zipcodes 8.0.0 plus local names. Never grants delivery coverage.
alter table public.checkout_settings add column if not exists florida_zip_cities jsonb;
update public.checkout_settings set enabled_pickup = true,
florida_zip_cities = '{
 "33002": [
  "Hialeah"
 ],
 "33004": [
  "Dania",
  "Dania Beach"
 ],
 "33008": [
  "Hallandale"
 ],
 "33009": [
  "Hallandale",
  "Hallandale Beach"
 ],
 "33010": [
  "Hialeah"
 ],
 "33011": [
  "Hialeah"
 ],
 "33012": [
  "Hialeah"
 ],
 "33013": [
  "Hialeah"
 ],
 "33014": [
  "Hialeah",
  "Miami Lakes"
 ],
 "33015": [
  "Hialeah"
 ],
 "33016": [
  "Hialeah",
  "Miami Lakes"
 ],
 "33017": [
  "Hialeah"
 ],
 "33018": [
  "Hialeah",
  "Miami Lakes"
 ],
 "33019": [
  "Hollywood"
 ],
 "33020": [
  "Hollywood"
 ],
 "33021": [
  "Hollywood"
 ],
 "33022": [
  "Hollywood"
 ],
 "33023": [
  "Hollywood",
  "Pembroke Pines",
  "Miramar"
 ],
 "33024": [
  "Hollywood",
  "Pembroke Pines"
 ],
 "33025": [
  "Hollywood",
  "Pembroke Pines",
  "Miramar"
 ],
 "33026": [
  "Hollywood",
  "Pembroke Pines"
 ],
 "33027": [
  "Hollywood",
  "Pembroke Pines",
  "Miramar"
 ],
 "33028": [
  "Pembroke Pines",
  "Hollywood"
 ],
 "33029": [
  "Hollywood",
  "Pembroke Pines",
  "Miramar"
 ],
 "33030": [
  "Homestead"
 ],
 "33031": [
  "Homestead"
 ],
 "33032": [
  "Homestead"
 ],
 "33033": [
  "Homestead"
 ],
 "33035": [
  "Homestead"
 ],
 "33039": [
  "Homestead"
 ],
 "33054": [
  "Opa Locka"
 ],
 "33055": [
  "Opa Locka",
  "Miami Gardens"
 ],
 "33056": [
  "Miami Gardens"
 ],
 "33081": [
  "Hollywood"
 ],
 "33082": [
  "Pembroke Pines"
 ],
 "33083": [
  "Hollywood"
 ],
 "33084": [
  "Hollywood"
 ],
 "33090": [
  "Homestead"
 ],
 "33092": [
  "Homestead"
 ],
 "33101": [
  "Miami"
 ],
 "33102": [
  "Miami"
 ],
 "33106": [
  "Miami"
 ],
 "33109": [
  "Miami Beach"
 ],
 "33110": [
  "Miami"
 ],
 "33111": [
  "Miami"
 ],
 "33112": [
  "Miami"
 ],
 "33114": [
  "Coral Gables"
 ],
 "33116": [
  "Miami"
 ],
 "33119": [
  "Miami Beach"
 ],
 "33122": [
  "Miami",
  "Doral"
 ],
 "33124": [
  "Miami"
 ],
 "33125": [
  "Miami"
 ],
 "33126": [
  "Miami"
 ],
 "33127": [
  "Miami"
 ],
 "33128": [
  "Miami"
 ],
 "33129": [
  "Miami"
 ],
 "33130": [
  "Miami"
 ],
 "33131": [
  "Miami"
 ],
 "33132": [
  "Miami"
 ],
 "33133": [
  "Miami"
 ],
 "33134": [
  "Miami",
  "Coral Gables"
 ],
 "33135": [
  "Miami"
 ],
 "33136": [
  "Miami"
 ],
 "33137": [
  "Miami"
 ],
 "33138": [
  "Miami"
 ],
 "33139": [
  "Miami Beach"
 ],
 "33140": [
  "Miami Beach"
 ],
 "33141": [
  "Miami Beach"
 ],
 "33142": [
  "Miami"
 ],
 "33143": [
  "Miami"
 ],
 "33144": [
  "Miami"
 ],
 "33145": [
  "Miami"
 ],
 "33146": [
  "Miami",
  "Coral Gables"
 ],
 "33147": [
  "Miami"
 ],
 "33149": [
  "Key Biscayne"
 ],
 "33150": [
  "Miami"
 ],
 "33151": [
  "Miami"
 ],
 "33152": [
  "Miami"
 ],
 "33153": [
  "Miami"
 ],
 "33154": [
  "Miami Beach"
 ],
 "33155": [
  "Miami"
 ],
 "33156": [
  "Miami",
  "Kendall"
 ],
 "33157": [
  "Miami",
  "Cutler Bay"
 ],
 "33158": [
  "Miami"
 ],
 "33159": [
  "Miami"
 ],
 "33160": [
  "North Miami Beach",
  "Aventura"
 ],
 "33161": [
  "Miami",
  "North Miami"
 ],
 "33162": [
  "Miami"
 ],
 "33163": [
  "Miami"
 ],
 "33164": [
  "Miami"
 ],
 "33165": [
  "Miami"
 ],
 "33166": [
  "Miami",
  "Doral",
  "Miami Springs"
 ],
 "33167": [
  "Miami"
 ],
 "33168": [
  "Miami"
 ],
 "33169": [
  "Miami",
  "Miami Gardens"
 ],
 "33170": [
  "Miami"
 ],
 "33172": [
  "Miami",
  "Doral"
 ],
 "33173": [
  "Miami",
  "Kendall"
 ],
 "33174": [
  "Miami"
 ],
 "33175": [
  "Miami"
 ],
 "33176": [
  "Miami",
  "Kendall"
 ],
 "33177": [
  "Miami"
 ],
 "33178": [
  "Miami",
  "Doral"
 ],
 "33179": [
  "Miami"
 ],
 "33180": [
  "Miami",
  "Aventura"
 ],
 "33181": [
  "Miami",
  "North Miami"
 ],
 "33182": [
  "Miami"
 ],
 "33183": [
  "Miami",
  "Kendall"
 ],
 "33184": [
  "Miami"
 ],
 "33185": [
  "Miami",
  "West Kendall"
 ],
 "33186": [
  "Miami",
  "Kendall",
  "West Kendall"
 ],
 "33187": [
  "Miami"
 ],
 "33188": [
  "Miami"
 ],
 "33189": [
  "Miami",
  "Cutler Bay"
 ],
 "33190": [
  "Miami",
  "Cutler Bay"
 ],
 "33191": [
  "Miami"
 ],
 "33192": [
  "Miami"
 ],
 "33193": [
  "Miami",
  "West Kendall"
 ],
 "33194": [
  "Miami"
 ],
 "33196": [
  "Miami",
  "West Kendall"
 ],
 "33197": [
  "Miami"
 ],
 "33198": [
  "Miami"
 ],
 "33199": [
  "Miami"
 ],
 "33206": [
  "Miami"
 ],
 "33222": [
  "Miami"
 ],
 "33231": [
  "Miami"
 ],
 "33233": [
  "Miami"
 ],
 "33234": [
  "Miami"
 ],
 "33238": [
  "Miami"
 ],
 "33239": [
  "Miami Beach"
 ],
 "33242": [
  "Miami"
 ],
 "33243": [
  "Miami"
 ],
 "33245": [
  "Miami"
 ],
 "33247": [
  "Miami"
 ],
 "33255": [
  "Miami"
 ],
 "33256": [
  "Miami"
 ],
 "33257": [
  "Miami"
 ],
 "33261": [
  "Miami"
 ],
 "33265": [
  "Miami"
 ],
 "33266": [
  "Miami"
 ],
 "33269": [
  "Miami"
 ],
 "33280": [
  "Miami"
 ],
 "33283": [
  "Miami"
 ],
 "33296": [
  "Miami"
 ],
 "33299": [
  "Miami"
 ],
 "33301": [
  "Fort Lauderdale"
 ],
 "33302": [
  "Fort Lauderdale"
 ],
 "33303": [
  "Fort Lauderdale"
 ],
 "33304": [
  "Fort Lauderdale"
 ],
 "33305": [
  "Fort Lauderdale"
 ],
 "33306": [
  "Fort Lauderdale"
 ],
 "33307": [
  "Fort Lauderdale"
 ],
 "33308": [
  "Fort Lauderdale"
 ],
 "33309": [
  "Fort Lauderdale"
 ],
 "33310": [
  "Fort Lauderdale"
 ],
 "33311": [
  "Fort Lauderdale"
 ],
 "33312": [
  "Fort Lauderdale"
 ],
 "33313": [
  "Fort Lauderdale"
 ],
 "33314": [
  "Fort Lauderdale",
  "Davie"
 ],
 "33315": [
  "Fort Lauderdale"
 ],
 "33316": [
  "Fort Lauderdale"
 ],
 "33317": [
  "Fort Lauderdale"
 ],
 "33318": [
  "Fort Lauderdale"
 ],
 "33319": [
  "Fort Lauderdale"
 ],
 "33320": [
  "Fort Lauderdale"
 ],
 "33322": [
  "Fort Lauderdale"
 ],
 "33323": [
  "Fort Lauderdale"
 ],
 "33324": [
  "Fort Lauderdale",
  "Davie"
 ],
 "33325": [
  "Fort Lauderdale"
 ],
 "33326": [
  "Fort Lauderdale",
  "Weston"
 ],
 "33327": [
  "Fort Lauderdale",
  "Weston"
 ],
 "33328": [
  "Fort Lauderdale",
  "Davie"
 ],
 "33329": [
  "Fort Lauderdale"
 ],
 "33330": [
  "Fort Lauderdale"
 ],
 "33331": [
  "Fort Lauderdale",
  "Weston"
 ],
 "33332": [
  "Fort Lauderdale",
  "Weston"
 ],
 "33334": [
  "Fort Lauderdale"
 ],
 "33335": [
  "Fort Lauderdale"
 ],
 "33336": [
  "Fort Lauderdale"
 ],
 "33337": [
  "Fort Lauderdale"
 ],
 "33338": [
  "Fort Lauderdale"
 ],
 "33339": [
  "Fort Lauderdale"
 ],
 "33340": [
  "Fort Lauderdale"
 ],
 "33345": [
  "Fort Lauderdale"
 ],
 "33346": [
  "Fort Lauderdale"
 ],
 "33348": [
  "Fort Lauderdale"
 ],
 "33349": [
  "Fort Lauderdale"
 ],
 "33351": [
  "Fort Lauderdale"
 ],
 "33355": [
  "Fort Lauderdale"
 ],
 "33359": [
  "Fort Lauderdale"
 ],
 "33394": [
  "Fort Lauderdale"
 ]
}'::jsonb
where store_id in (select id from public.stores where slug='el-corral-criollo')
and delivery_address_mode='distance' and delivery_mile_tiers is not null
and delivery_origin_address='4165 E 8th Ave, Hialeah, FL 33013';
-- Software License Agreement (BSD License)
--
-- Copyright (c) 2007, Dav Glass <davglass@gmail.com>.
-- All rights reserved.
--
-- Redistribution and use of this software in source and binary forms, with or without modification, are
-- permitted provided that the following conditions are met:
--
-- * Redistributions of source code must retain the above
--   copyright notice, this list of conditions and the
--   following disclaimer.
--
-- * Redistributions in binary form must reproduce the above
--   copyright notice, this list of conditions and the
--   following disclaimer in the documentation and/or other
--   materials provided with the distribution.
--
-- * The name of Dav Glass may not be used to endorse or promote products
--   derived from this software without specific prior
--   written permission of Dav Glass.
--
-- THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED
-- WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A
-- PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
-- ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
-- LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
-- INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
-- TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF
-- ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
--
